"""
Shared validation functions for Firecrawl v2 API.
"""

from typing import Optional, Dict, Any, List
from urllib.parse import unquote
from ..types import (
    ScrapeOptions,
    ScrapeFormats,
    VideoFormat,
    LinksFormat,
    EmailsFormat,
    PhoneNumbersFormat,
    ParseRulesFormat,
    _validate_network_url_patterns,
    _validate_and_normalize_parse_rules,
)


def _convert_format_string(format_str: str) -> str:
    """
    Convert format string from snake_case to camelCase.
    
    Args:
        format_str: Format string in snake_case
        
    Returns:
        Format string in camelCase
    """
    format_mapping = {
        "raw_html": "rawHtml",
        "change_tracking": "changeTracking",
        "phone_numbers": "phoneNumbers",
        "screenshot_full_page": "screenshot@fullPage"
    }
    return format_mapping.get(format_str, format_str)


def normalize_schema_for_openai(schema: Any) -> Any:
    """
    Normalize a schema for OpenAI compatibility by handling recursive references.
    
    Args:
        schema: Schema to normalize
        
    Returns:
        Normalized schema
    """
    if not schema or not isinstance(schema, dict):
        return schema

    visited = set()

    def normalize_object(obj: Any) -> Any:
        if not isinstance(obj, dict):
            if isinstance(obj, list):
                return [normalize_object(item) for item in obj]
            return obj

        obj_id = id(obj)
        if obj_id in visited:
            return obj
        visited.add(obj_id)

        normalized = dict(obj)

        # Handle $ref recursion
        if "$ref" in normalized:
            visited.discard(obj_id)
            return normalized

        if "$defs" in normalized:
            defs = normalized.pop("$defs")
            processed_rest = {}
            
            for key, value in normalized.items():
                if isinstance(value, dict) and "$ref" not in value:
                    processed_rest[key] = normalize_object(value)
                else:
                    processed_rest[key] = value
            
            normalized_defs = {}
            for key, value in defs.items():
                normalized_defs[key] = normalize_object(value)
            
            result = {**processed_rest, "$defs": normalized_defs}
            visited.discard(obj_id)
            return result

        if (normalized.get("type") == "object" and 
            "properties" in normalized and 
            normalized.get("additionalProperties") is True):
            del normalized["additionalProperties"]

        if (normalized.get("type") == "object" and 
            "required" in normalized and 
            "properties" in normalized):
            if (isinstance(normalized["required"], list) and 
                isinstance(normalized["properties"], dict)):
                valid_required = [field for field in normalized["required"] 
                               if field in normalized["properties"]]
                if valid_required:
                    normalized["required"] = valid_required
                else:
                    del normalized["required"]
            else:
                del normalized["required"]

        for key, value in list(normalized.items()):
            if isinstance(value, dict) and "$ref" not in value:
                normalized[key] = normalize_object(value)
            elif isinstance(value, list):
                normalized[key] = [normalize_object(item) if isinstance(item, dict) else item for item in value]

        visited.discard(obj_id)
        return normalized

    return normalize_object(schema)


def validate_schema_for_openai(schema: Any) -> bool:
    """
    Validate schema for OpenAI compatibility.
    
    Args:
        schema: Schema to validate
        
    Returns:
        True if schema is valid, False otherwise
    """
    if not schema or not isinstance(schema, dict):
        return True

    visited = set()

    def has_invalid_structure(obj: Any) -> bool:
        if not isinstance(obj, dict):
            return False

        obj_id = id(obj)
        if obj_id in visited:
            return False
        visited.add(obj_id)

        if "$ref" in obj:
            visited.discard(obj_id)
            return False

        if (obj.get("type") == "object" and 
            "properties" not in obj and 
            "patternProperties" not in obj and 
            obj.get("additionalProperties") is True):
            visited.discard(obj_id)
            return True

        for value in obj.values():
            if isinstance(value, dict) and "$ref" not in value:
                if has_invalid_structure(value):
                    visited.discard(obj_id)
                    return True
            elif isinstance(value, list):
                for item in value:
                    if isinstance(item, dict) and "$ref" not in item:
                        if has_invalid_structure(item):
                            visited.discard(obj_id)
                            return True

        visited.discard(obj_id)
        return False

    return not has_invalid_structure(schema)


OPENAI_SCHEMA_ERROR_MESSAGE = (
    "Schema contains invalid structure for OpenAI: object type with no 'properties' defined "
    "but 'additionalProperties: true' (schema-less dictionary not supported by OpenAI). "
    "Please define specific properties for your object. Note: Recursive schemas using '$ref' are supported."
)


def _contains_recursive_ref(obj: Any, target_def_name: str, defs: Dict[str, Any], visited: Optional[set] = None) -> bool:
    """
    Check if an object contains a recursive reference to a specific definition.
    
    Args:
        obj: Object to check
        target_def_name: Name of the definition to check for recursion
        defs: Dictionary of definitions
        visited: Set of visited object keys to detect cycles
        
    Returns:
        True if recursive reference is found, False otherwise
    """
    if not obj or not isinstance(obj, (dict, list)):
        return False
    
    if visited is None:
        visited = set()
    
    import json
    obj_key = json.dumps(obj, sort_keys=True, default=str)
    if obj_key in visited:
        return False
    visited.add(obj_key)
    
    try:
        if isinstance(obj, dict):
            if "$ref" in obj and isinstance(obj["$ref"], str):
                ref_path = obj["$ref"].split("/")
                if len(ref_path) >= 3 and ref_path[0] == "#" and ref_path[1] == "$defs":
                    def_name = ref_path[-1]
                    if def_name == target_def_name:
                        return True
                    if def_name in defs:
                        return _contains_recursive_ref(defs[def_name], target_def_name, defs, visited)
            
            for value in obj.values():
                if _contains_recursive_ref(value, target_def_name, defs, visited):
                    return True
        
        elif isinstance(obj, list):
            for item in obj:
                if _contains_recursive_ref(item, target_def_name, defs, visited):
                    return True
    
    finally:
        visited.discard(obj_key)
    
    return False


def _check_for_circular_defs(defs: Dict[str, Any]) -> bool:
    """
    Check if $defs contain circular references.
    
    Args:
        defs: Dictionary of definitions to check
        
    Returns:
        True if circular references are found, False otherwise
    """
    if not defs:
        return False
    
    for def_name, def_value in defs.items():
        if _contains_recursive_ref(def_value, def_name, defs):
            return True
    
    return False


def resolve_refs(obj: Any, defs: Dict[str, Any], visited: Optional[set] = None, depth: int = 0) -> Any:
    """
    Resolve $ref references in a JSON schema object.
    
    Args:
        obj: Object to resolve references in
        defs: Dictionary of definitions
        visited: Set to track visited objects and prevent infinite recursion
        depth: Current recursion depth
        
    Returns:
        Object with resolved references
    """
    if not obj or not isinstance(obj, (dict, list)) or depth > 10:
        return obj
    
    if visited is None:
        visited = set()
    
    obj_id = id(obj)
    if obj_id in visited:
        return obj
    
    visited.add(obj_id)
    
    try:
        if isinstance(obj, dict):
            if "$ref" in obj and isinstance(obj["$ref"], str):
                reference = obj["$ref"]
                if reference.startswith("#/"):
                    # Resolve the complete local JSON Pointer. Looking up only
                    # the final segment can select an unrelated top-level def
                    # when the pointer targets a nested property.
                    pointer = unquote(reference[2:]).split("/")
                    if pointer and pointer[0] == "$defs":
                        target: Any = defs
                        for token in pointer[1:]:
                            token = token.replace("~1", "/").replace("~0", "~")
                            if isinstance(target, dict) and token in target:
                                target = target[token]
                            elif isinstance(target, list) and (
                                token == "0"
                                or (
                                    token
                                    and token[0] in "123456789"
                                    and all(char in "0123456789" for char in token[1:])
                                )
                            ):
                                index = int(token)
                                if index >= len(target):
                                    target = None
                                    break
                                target = target[index]
                            else:
                                target = None
                                break

                        if isinstance(target, dict):
                            annotation_keywords = {
                                "$comment",
                                "title",
                                "description",
                                "default",
                                "deprecated",
                                "readOnly",
                                "writeOnly",
                                "examples",
                            }
                            sibling_annotations = {
                                key: value
                                for key, value in obj.items()
                                if key != "$ref" and key in annotation_keywords
                            }
                            has_validation_siblings = any(
                                key != "$ref" and key not in annotation_keywords
                                for key in obj
                            )

                            # Keep the reference and its validation siblings at
                            # the same schema location. Moving them into an
                            # allOf branch can change keywords such as
                            # additionalProperties, which depend on sibling
                            # properties. The caller preserves the original
                            # schema and $defs when a reference remains.
                            if has_validation_siblings:
                                return obj

                            resolved = resolve_refs(
                                dict(target), defs, visited, depth + 1
                            )
                            if isinstance(resolved, dict):
                                # Local annotations override target metadata.
                                resolved.update(sibling_annotations)
                                return resolved
                return obj
            
            resolved = {}
            for key, value in obj.items():
                if key == "$defs":
                    continue  
                resolved[key] = resolve_refs(value, defs, visited, depth + 1)
            return resolved
        
        elif isinstance(obj, list):
            return [resolve_refs(item, defs, visited, depth + 1) for item in obj]
        
    finally:
        visited.discard(obj_id)
    
    return obj


def detect_recursive_schema(schema: Any) -> bool:
    """
    Detect if a schema contains recursive references.
    
    Args:
        schema: Schema to analyze
        
    Returns:
        True if schema has recursive patterns, False otherwise
    """
    if not schema or not isinstance(schema, dict):
        return False

    import json
    schema_string = json.dumps(schema)
    has_refs = (
        '"$ref"' in schema_string or
        "#/$defs/" in schema_string or
        "#/definitions/" in schema_string
    )
    has_defs = bool(schema.get("$defs") or schema.get("definitions"))
    
    return has_refs or has_defs


def select_model_for_schema(schema: Any = None) -> Dict[str, str]:
    """
    Select appropriate model based on schema complexity.
    
    Args:
        schema: Schema to analyze
        
    Returns:
        Dict with modelName and reason
    """
    if not schema:
        return {"modelName": "gpt-4o-mini", "reason": "no_schema"}
    
    if detect_recursive_schema(schema):
        return {"modelName": "gpt-4o", "reason": "recursive_schema_detected"}
    
    return {"modelName": "gpt-4o-mini", "reason": "simple_schema"}


def _normalize_schema(schema: Any) -> Optional[Dict[str, Any]]:
    """
    Normalize a schema object which may be a dict, Pydantic BaseModel subclass,
    or a Pydantic model instance into a plain dict.
    """
    try:
        # Pydantic v2 BaseModel subclass: has "model_json_schema"
        if hasattr(schema, "model_json_schema") and callable(schema.model_json_schema):
            return schema.model_json_schema()
        # Pydantic v2 BaseModel instance: has "model_dump" or "model_json_schema"
        if hasattr(schema, "model_dump") and callable(schema.model_dump):
            # Try to get JSON schema if available on the class
            mjs = getattr(schema.__class__, "model_json_schema", None)
            if callable(mjs):
                return schema.__class__.model_json_schema()
            # Fallback to data shape (not ideal, but better than dropping)
            return schema.model_dump()
        # Pydantic v1 BaseModel subclass: has "schema"
        if hasattr(schema, "schema") and callable(schema.schema):
            return schema.schema()
        # Pydantic v1 BaseModel instance
        if hasattr(schema, "dict") and callable(schema.dict):
            # Prefer class-level schema if present
            sch = getattr(schema.__class__, "schema", None)
            if callable(sch):
                return schema.__class__.schema()
            return schema.dict()
    except Exception:
        pass
    # Already a dict or unsupported type
    return schema if isinstance(schema, dict) else None


def _validate_json_format(format_obj: Any) -> Dict[str, Any]:
    """
    Validate and prepare json format object.
    
    Args:
        format_obj: Format object that should be json type
        
    Returns:
        Validated json format dict
        
    Raises:
        ValueError: If json format is missing required fields
    """
    if not isinstance(format_obj, dict):
        raise ValueError("json format must be an object with 'type', 'prompt', and 'schema' fields")
    
    if format_obj.get('type') != 'json':
        raise ValueError("json format must have type='json'")
    
    # prompt is optional in v2; only normalize when present
    # schema is recommended; if provided, normalize Pydantic forms
    schema = format_obj.get('schema')
    normalized = dict(format_obj)
    if "check_prompt_injection" in normalized:
        normalized["checkPromptInjection"] = normalized.pop("check_prompt_injection")
    if schema is not None:
        normalized_schema = _normalize_schema(schema)
        if normalized_schema is not None:
            # Handle schema reference resolution similar to TypeScript implementation
            if isinstance(normalized_schema, dict):
                defs = normalized_schema.get("$defs", {})
                import json
                schema_string = json.dumps(normalized_schema)
                has_any_refs = (
                    normalized_schema.get("$defs") or
                    '"$ref"' in schema_string or
                    "#/$defs/" in schema_string
                )
                
                if has_any_refs:
                    try:
                        resolved_schema = resolve_refs(normalized_schema, defs)
                        resolved_string = json.dumps(resolved_schema)
                        has_remaining_refs = '"$ref"' in resolved_string or "#/$defs/" in resolved_string
                        
                        if not has_remaining_refs:
                            normalized_schema = resolved_schema
                            # Remove $defs after successful resolution
                            if isinstance(normalized_schema, dict) and "$defs" in normalized_schema:
                                del normalized_schema["$defs"]
                        # If refs remain, preserve original schema
                    except Exception:
                        # Failed to resolve refs, preserve original schema
                        pass
                else:
                    # No recursive references detected, resolve refs anyway
                    try:
                        normalized_schema = resolve_refs(normalized_schema, defs)
                        if isinstance(normalized_schema, dict) and "$defs" in normalized_schema:
                            del normalized_schema["$defs"]
                    except Exception:
                        pass
            
            # Apply OpenAI normalization and validation
            openai_normalized_schema = normalize_schema_for_openai(normalized_schema)
            if not validate_schema_for_openai(openai_normalized_schema):
                raise ValueError(OPENAI_SCHEMA_ERROR_MESSAGE)
            
            normalized['schema'] = openai_normalized_schema
    return normalized


def _validate_query_format(format_obj: Any) -> Dict[str, Any]:
    """
    Validate and prepare query format object.

    Args:
        format_obj: Format object that should be query type

    Returns:
        Validated query format dict

    Raises:
        ValueError: If query format is missing required 'prompt' field
    """
    if not isinstance(format_obj, dict):
        raise ValueError("query format must be an object with 'type' and 'prompt' fields")

    if not isinstance(format_obj.get('prompt'), str) or not format_obj['prompt'].strip():
        raise ValueError("query format requires a non-empty 'prompt' string")

    if "directQuote" in format_obj:
        raise ValueError("query format uses 'mode' instead of 'directQuote'")

    mode = format_obj.get("mode")
    if mode is not None and mode not in ("freeform", "directQuote"):
        raise ValueError("query format mode must be 'freeform' or 'directQuote'")

    return format_obj


def _normalize_video_format(format_obj: Dict[str, Any]) -> Dict[str, Any]:
    """Prepare a video format object, sending a validated max_resolution as maxResolution."""
    max_resolution = format_obj.get("max_resolution", format_obj.get("maxResolution"))
    normalized = {
        k: v for k, v in format_obj.items() if k not in ("max_resolution", "maxResolution")
    }
    normalized["type"] = "video"
    if max_resolution is not None:
        normalized["maxResolution"] = VideoFormat(max_resolution=max_resolution).max_resolution
    return normalized


_MAX_SCREENSHOT_CLIP_DIMENSION_PX = 65_000
_MAX_SCREENSHOT_WEBP_DIMENSION_PX = 16_383
_MAX_SCREENSHOT_CLIP_PIXELS = 40_000_000
_MAX_SCREENSHOT_SELECTOR_LENGTH = 2048


def _validate_screenshot_options(normalized: Dict[str, Any]) -> None:
    """Validate screenshot format/action options against API constraints."""
    import math

    quality = normalized.get("quality")
    if quality is not None:
        if (
            isinstance(quality, bool)
            or not isinstance(quality, (int, float))
            or not math.isfinite(quality)
            or quality < 1
            or quality > 100
        ):
            raise ValueError("screenshot quality must be a finite number between 1 and 100")

    fmt = normalized.get("format")
    if fmt is not None and fmt not in ("png", "jpeg", "webp"):
        raise ValueError("screenshot format must be 'png', 'jpeg', or 'webp'")

    selector = normalized.get("selector")
    if selector is not None:
        if not isinstance(selector, str) or not selector.strip():
            raise ValueError("screenshot selector must be a non-empty string")
        trimmed = selector.strip()
        if len(trimmed) > _MAX_SCREENSHOT_SELECTOR_LENGTH:
            raise ValueError(
                f"screenshot selector cannot exceed {_MAX_SCREENSHOT_SELECTOR_LENGTH} characters"
            )
        normalized["selector"] = trimmed

    clip = normalized.get("clip")
    if clip is not None:
        if not isinstance(clip, dict):
            raise ValueError("screenshot clip must be an object with x, y, width, and height")
        allowed = {"x", "y", "width", "height"}
        if set(clip.keys()) != allowed:
            raise ValueError("screenshot clip must contain exactly x, y, width, and height")
        x, y, width, height = clip["x"], clip["y"], clip["width"], clip["height"]
        for val in (x, y, width, height):
            if (
                isinstance(val, bool)
                or not isinstance(val, (int, float))
                or not math.isfinite(val)
            ):
                raise ValueError("screenshot clip coordinates and dimensions must be finite numbers")
        if (
            x < 0
            or y < 0
            or x > _MAX_SCREENSHOT_CLIP_DIMENSION_PX
            or y > _MAX_SCREENSHOT_CLIP_DIMENSION_PX
            or width < 1
            or height < 1
            or width > _MAX_SCREENSHOT_CLIP_DIMENSION_PX
            or height > _MAX_SCREENSHOT_CLIP_DIMENSION_PX
        ):
            raise ValueError("screenshot clip has invalid coordinates or dimensions")
        if width * height > _MAX_SCREENSHOT_CLIP_PIXELS:
            raise ValueError("screenshot clip area cannot exceed 40 megapixels")
        if fmt == "webp" and (
            width > _MAX_SCREENSHOT_WEBP_DIMENSION_PX
            or height > _MAX_SCREENSHOT_WEBP_DIMENSION_PX
        ):
            raise ValueError(
                f"WebP screenshots support a maximum clip width and height of {_MAX_SCREENSHOT_WEBP_DIMENSION_PX} pixels"
            )

    full_page = normalized.get("fullPage")
    if full_page is not None and not isinstance(full_page, bool):
        raise ValueError("screenshot fullPage must be a boolean")
    settle_animations = normalized.get("settleAnimations")
    if settle_animations is not None and not isinstance(settle_animations, bool):
        raise ValueError("screenshot settleAnimations must be a boolean")
    if selector is not None and full_page is True:
        raise ValueError("Cannot combine 'selector' with 'fullPage: true'")
    if clip is not None and full_page is True:
        raise ValueError("Cannot combine 'clip' with 'fullPage: true'")
    if selector is not None and clip is not None:
        raise ValueError("Cannot combine 'selector' with 'clip'")


def _normalize_screenshot_options(obj: Dict[str, Any]) -> Dict[str, Any]:
    """Normalize screenshot format/action options from snake_case to camelCase."""
    normalized = {k: v for k, v in obj.items() if v is not None}
    normalized["type"] = "screenshot"
    if "full_page" in normalized:
        normalized["fullPage"] = normalized.pop("full_page")
    if "settle_animations" in normalized:
        normalized["settleAnimations"] = normalized.pop("settle_animations")
    vp = normalized.get("viewport")
    if hasattr(vp, "model_dump"):
        normalized["viewport"] = vp.model_dump(exclude_none=True)
    clip = normalized.get("clip")
    if hasattr(clip, "model_dump"):
        normalized["clip"] = clip.model_dump(exclude_none=True)
    _validate_screenshot_options(normalized)
    return normalized


def _validate_question_format(format_obj: Any) -> Dict[str, Any]:
    """Validate and prepare question format object."""
    if not isinstance(format_obj, dict):
        raise ValueError("question format must be an object with 'type' and 'question' fields")

    if not isinstance(format_obj.get('question'), str) or not format_obj['question'].strip():
        raise ValueError("question format requires a non-empty 'question' string")

    return format_obj


def _validate_highlights_format(format_obj: Any) -> Dict[str, Any]:
    """Validate and prepare highlights format object."""
    if not isinstance(format_obj, dict):
        raise ValueError("highlights format must be an object with 'type' and 'query' fields")

    if not isinstance(format_obj.get('query'), str) or not format_obj['query'].strip():
        raise ValueError("highlights format requires a non-empty 'query' string")

    return format_obj


def _validate_network_format(format_obj: Any) -> Dict[str, Any]:
    """Validate and prepare network format object."""
    if not isinstance(format_obj, dict):
        raise ValueError("network format must be an object with 'type' and 'urls' fields")

    _validate_network_url_patterns(format_obj.get('urls'))

    return format_obj


def _normalize_links_format(format_obj: Any) -> Dict[str, Any]:
    """Validate and normalize links format object (include_text -> includeText)."""
    if not isinstance(format_obj, dict):
        raise ValueError("links format must be an object with 'type' field")

    allowed_input_keys = {"type", "include_text", "includeText"}
    extra_keys = set(format_obj.keys()) - allowed_input_keys
    if extra_keys:
        raise ValueError(
            f"Unrecognized key(s) in links format: {', '.join(sorted(extra_keys))}"
        )

    has_snake = "include_text" in format_obj and format_obj["include_text"] is not None
    has_camel = "includeText" in format_obj and format_obj["includeText"] is not None
    if has_snake and not isinstance(format_obj["include_text"], bool):
        raise ValueError("links format 'includeText' must be a boolean")
    if has_camel and not isinstance(format_obj["includeText"], bool):
        raise ValueError("links format 'includeText' must be a boolean")
    if has_snake and has_camel and format_obj["include_text"] != format_obj["includeText"]:
        raise ValueError(
            "links format cannot specify conflicting 'include_text' and 'includeText' values"
        )

    normalized: Dict[str, Any] = {"type": "links"}
    if has_snake:
        normalized["includeText"] = format_obj["include_text"]
    elif has_camel:
        normalized["includeText"] = format_obj["includeText"]

    return normalized


def _validate_simple_format(format_obj: Any, expected_type: str) -> Dict[str, Any]:
    """Validate a strict type-only format object (e.g. emails, phoneNumbers)."""
    if not isinstance(format_obj, dict):
        raise ValueError(f"{expected_type} format must be an object with 'type' field")

    extra_keys = set(format_obj.keys()) - {"type"}
    if extra_keys:
        raise ValueError(
            f"Unrecognized key(s) in {expected_type} format: {', '.join(sorted(extra_keys))}"
        )

    return {"type": expected_type}


def _validate_parse_format(format_obj: Any) -> Dict[str, Any]:
    """Validate and prepare deterministic CSS parse format object."""
    if not isinstance(format_obj, dict):
        raise ValueError("parse format must be an object with 'type' and 'rules' fields")

    if format_obj.get("type") != "parse":
        raise ValueError("parse format must have type='parse'")

    extra_keys = set(format_obj.keys()) - {"type", "rules"}
    if extra_keys:
        raise ValueError(
            f"Unrecognized key(s) in parse format: {', '.join(sorted(extra_keys))}"
        )

    normalized_rules = _validate_and_normalize_parse_rules(format_obj.get("rules"))
    return {"type": "parse", "rules": normalized_rules}


def _convert_format_item(fmt: Any) -> Any:
    """Validate and convert a single format item to its wire representation."""
    if isinstance(fmt, str):
        if fmt == "json":
            raise ValueError("json format must be an object with 'type', 'prompt', and 'schema' fields")
        if fmt == "query":
            raise ValueError("query format must be an object with 'type' and 'prompt' fields")
        if fmt == "question":
            raise ValueError("question format must be an object with 'type' and 'question' fields")
        if fmt == "highlights":
            raise ValueError("highlights format must be an object with 'type' and 'query' fields")
        if fmt == "network":
            raise ValueError("network format must be an object with 'type' and 'urls' fields")
        if fmt == "parse":
            raise ValueError("parse format must be an object with 'type' and 'rules' fields")
        return _convert_format_string(fmt)
    if isinstance(fmt, dict):
        fmt_type = _convert_format_string(fmt.get('type')) if fmt.get('type') else None
        if fmt_type == 'json':
            return _validate_json_format({**fmt, 'type': 'json'})
        if fmt_type == 'question':
            return _validate_question_format(fmt)
        if fmt_type == 'highlights':
            return _validate_highlights_format(fmt)
        if fmt_type == 'network':
            return _validate_network_format(fmt)
        if fmt_type == 'parse':
            return _validate_parse_format(fmt)
        if fmt_type == 'links':
            return _normalize_links_format(fmt)
        if fmt_type == 'emails':
            return _validate_simple_format(fmt, 'emails')
        if fmt_type == 'phoneNumbers':
            return _validate_simple_format(fmt, 'phoneNumbers')
        if fmt_type == 'query':
            return _validate_query_format(fmt)
        if fmt_type == 'video':
            return _normalize_video_format(fmt)
        if fmt_type == 'screenshot':
            return _normalize_screenshot_options(fmt)
        if 'type' in fmt:
            fmt['type'] = fmt_type or fmt['type']
        return fmt
    if hasattr(fmt, 'type'):
        if fmt.type == 'json':
            return _validate_json_format(fmt.model_dump())
        if fmt.type == 'question':
            return _validate_question_format(fmt.model_dump(exclude_none=True))
        if fmt.type == 'highlights':
            return _validate_highlights_format(fmt.model_dump(exclude_none=True))
        if fmt.type == 'screenshot':
            return _normalize_screenshot_options(fmt.model_dump(exclude_none=True))
        if fmt.type == 'network':
            return _validate_network_format(fmt.model_dump(exclude_none=True))
        if isinstance(fmt, ParseRulesFormat) or fmt.type == 'parse':
            return _validate_parse_format(fmt.model_dump(exclude_none=True))
        if isinstance(fmt, LinksFormat):
            return _normalize_links_format(fmt.model_dump(exclude_none=True))
        if isinstance(fmt, EmailsFormat):
            return {"type": "emails"}
        if isinstance(fmt, PhoneNumbersFormat):
            return {"type": "phoneNumbers"}
        if fmt.type == 'query':
            return _validate_query_format(fmt.model_dump(exclude_none=True))
        if fmt.type == 'video':
            return _normalize_video_format(fmt.model_dump(exclude_none=True))
        if fmt.type in ('changeTracking', 'change_tracking'):
            data = fmt.model_dump(exclude_none=True)
            data['type'] = _convert_format_string(data.get('type', fmt.type))
            return data
        return _convert_format_string(fmt.type)
    return fmt


def validate_scrape_options(options: Optional[ScrapeOptions]) -> Optional[ScrapeOptions]:
    """
    Validate and normalize scrape options.
    
    Args:
        options: Scraping options to validate
        
    Returns:
        Validated options or None
        
    Raises:
        ValueError: If options are invalid
    """
    if options is None:
        return None
    
    # Validate timeout
    if options.timeout is not None and options.timeout <= 0:
        raise ValueError("Timeout must be positive")
    
    # Validate wait_for
    if options.wait_for is not None:
        if isinstance(options.wait_for, bool):
            raise ValueError("wait_for must be an integer or CSS selector string")
        if isinstance(options.wait_for, int):
            if options.wait_for < 0:
                raise ValueError("wait_for must be non-negative")
            if options.wait_for > 60000:
                raise ValueError("wait_for must be at most 60000 milliseconds")
        elif isinstance(options.wait_for, str):
            trimmed = options.wait_for.strip()
            if len(trimmed) == 0:
                raise ValueError("wait_for selector must not be empty")
            if len(trimmed) > 2048:
                raise ValueError("wait_for selector must be at most 2048 characters")
            if trimmed[0].isdigit():
                raise ValueError("wait_for selector must be a valid CSS selector, not a numeric string")

    # Validate viewport
    if options.viewport is not None:
        vp = options.viewport.model_dump() if hasattr(options.viewport, "model_dump") else options.viewport
        width = vp.get("width") if isinstance(vp, dict) else None
        height = vp.get("height") if isinstance(vp, dict) else None
        if not isinstance(width, int) or isinstance(width, bool) or width < 240 or width > 7680:
            raise ValueError("viewport.width must be an integer between 240 and 7680")
        if not isinstance(height, int) or isinstance(height, bool) or height < 240 or height > 4320:
            raise ValueError("viewport.height must be an integer between 240 and 4320")

    # Validate parse, links, and contact format constraints early so direct
    # callers of validate_scrape_options catch invalid inputs consistently.
    raw_formats = getattr(options, "formats", None)
    format_items = (
        raw_formats.formats
        if isinstance(raw_formats, ScrapeFormats)
        else raw_formats
    )
    if isinstance(format_items, list):
        parse_count = 0
        for fmt in format_items:
            if fmt == "parse":
                raise ValueError("parse format must be an object with 'type' and 'rules' fields")
            if isinstance(fmt, dict):
                fmt_type = _convert_format_string(fmt.get("type")) if fmt.get("type") else None
                if fmt_type == "parse":
                    parse_count += 1
                    _validate_parse_format(fmt)
                elif fmt_type == "links":
                    _normalize_links_format(fmt)
                elif fmt_type == "emails":
                    _validate_simple_format(fmt, "emails")
                elif fmt_type == "phoneNumbers":
                    _validate_simple_format(fmt, "phoneNumbers")
            elif isinstance(fmt, ParseRulesFormat) or (
                hasattr(fmt, "type") and getattr(fmt, "type", None) == "parse"
            ):
                parse_count += 1
                _validate_parse_format(fmt.model_dump(exclude_none=True))
            if parse_count > 1:
                raise ValueError("You may only specify one parse format")

    return options


def prepare_scrape_options(options: Optional[ScrapeOptions]) -> Optional[Dict[str, Any]]:
    """
    Prepare ScrapeOptions for API submission with manual snake_case to camelCase conversion.
    
    Args:
        options: ScrapeOptions to prepare
        
    Returns:
        Dictionary ready for API submission or None if options is None
    """
    if options is None:
        return None
    
    # Validate options first
    validated_options = validate_scrape_options(options)
    if validated_options is None:
        return None
    
    # Apply default values for None fields
    default_values = {
        "only_main_content": True,
        "mobile": False,
        "remove_base64_images": True,
        "fast_mode": False,
        "block_ads": True,
        "max_age": 14400000,
        "store_in_cache": True
    }
    
    # Convert to dict and handle manual snake_case to camelCase conversion
    options_data = validated_options.model_dump(exclude_none=True)
    
    # Apply defaults for None fields
    for field, default_value in default_values.items():
        if field not in options_data:
            options_data[field] = default_value
    
    scrape_data = {}
    
    # Manual field mapping for snake_case to camelCase conversion
    field_mappings = {
        "include_tags": "includeTags",
        "exclude_tags": "excludeTags",
        "only_main_content": "onlyMainContent",
        "wait_for": "waitFor",
        "color_scheme": "colorScheme",
        "dismiss_cookies": "dismissCookies",
        "dismiss_popups": "dismissPopups",
        "include_frames": "includeFrames",
        "skip_tls_verification": "skipTlsVerification",
        "remove_base64_images": "removeBase64Images",
        "fast_mode": "fastMode",
        "use_mock": "useMock",
        "block_ads": "blockAds",
        "store_in_cache": "storeInCache",
        "web_bot_auth": "webBotAuth",
        "max_age": "maxAge",
        "min_age": "minAge",
        "redact_pii": "redactPII",
        "check_prompt_injection": "checkPromptInjection",
        "threat_protection": "threatProtection",
        "audit_metadata": "auditMetadata",
    }
    
    # Apply field mappings
    for snake_case, camel_case in field_mappings.items():
        if snake_case in options_data:
            scrape_data[camel_case] = options_data.pop(snake_case)

    # redactPII may be a nested object whose inner `replace_style` field
    # also needs camel-casing.
    if isinstance(scrape_data.get("redactPII"), dict):
        if "replace_style" in scrape_data["redactPII"]:
            scrape_data["redactPII"]["replaceStyle"] = scrape_data["redactPII"].pop(
                "replace_style"
            )

    # threatProtection is a nested object whose inner fields also need
    # camel-casing.
    if isinstance(scrape_data.get("threatProtection"), dict):
        threat_data = scrape_data["threatProtection"]
        for snake_case, camel_case in (
            ("risk_score_threshold", "riskScoreThreshold"),
            ("blocked_tlds", "blockedTlds"),
            ("failure_policy", "failurePolicy"),
        ):
            if snake_case in threat_data:
                threat_data[camel_case] = threat_data.pop(snake_case)
    
    # Handle special cases
    for key, value in options_data.items():
        if value is not None:
            if key == "integration":
                scrape_data["integration"] = (str(value).strip() or None)
                continue
            if key == "formats":
                # Handle formats conversion
                converted_formats: List[Any] = []

                # Prefer using original object to detect ScrapeFormats vs list
                original_formats = getattr(options, 'formats', None)

                if isinstance(original_formats, ScrapeFormats):
                    # Include explicit list first
                    if original_formats.formats:
                        for fmt in original_formats.formats:
                            converted_formats.append(_convert_format_item(fmt))

                    # Add booleans from ScrapeFormats
                    if original_formats.markdown:
                        converted_formats.append("markdown")
                    if original_formats.html:
                        converted_formats.append("html")
                    if original_formats.raw_html:
                        converted_formats.append("rawHtml")
                    if original_formats.summary:
                        converted_formats.append("summary")
                    if original_formats.links:
                        converted_formats.append("links")
                    if original_formats.emails:
                        converted_formats.append("emails")
                    if original_formats.phone_numbers:
                        converted_formats.append("phoneNumbers")
                    if original_formats.screenshot:
                        converted_formats.append("screenshot")
                    if original_formats.change_tracking:
                        converted_formats.append("changeTracking")
                    # Note: We intentionally do not auto-include 'json' when boolean is set,
                    # because JSON requires an object with schema/prompt. The caller must
                    # supply the full json format object explicitly.
                elif isinstance(original_formats, list):
                    for fmt in original_formats:
                        converted_formats.append(_convert_format_item(fmt))
                else:
                    # Fallback: try to iterate over value if it's a list-like
                    try:
                        for fmt in value:
                            converted_formats.append(fmt)
                    except TypeError:
                        pass

                if converted_formats:
                    has_raw_base64 = any(
                        item == "rawBase64"
                        or (isinstance(item, dict) and item.get("type") == "rawBase64")
                        for item in converted_formats
                    )
                    network_count = sum(
                        1
                        for item in converted_formats
                        if isinstance(item, dict) and item.get("type") == "network"
                    )
                    parse_count = sum(
                        1
                        for item in converted_formats
                        if isinstance(item, dict) and item.get("type") == "parse"
                    )
                    if has_raw_base64 and network_count > 0:
                        raise ValueError("The network format cannot be combined with rawBase64")
                    if network_count > 1:
                        raise ValueError("You may only specify one network format")
                    if parse_count > 1:
                        raise ValueError("You may only specify one parse format")
                    scrape_data["formats"] = converted_formats
            elif key == "actions":
                # Handle actions conversion
                converted_actions = []
                for action in value:
                    if isinstance(action, dict):
                        if action.get("type") == "screenshot":
                            converted_actions.append(_normalize_screenshot_options(action))
                            continue
                        # Convert action dict
                        converted_action = {}
                        for action_key, action_value in action.items():
                            if action_key == "full_page":
                                converted_action["fullPage"] = action_value
                            elif action_key == "settle_animations":
                                converted_action["settleAnimations"] = action_value
                            else:
                                converted_action[action_key] = action_value
                        converted_actions.append(converted_action)
                    else:
                        # Handle action objects
                        action_data = action.model_dump(exclude_none=True)
                        if action_data.get("type") == "screenshot":
                            converted_actions.append(_normalize_screenshot_options(action_data))
                            continue
                        converted_action = {}
                        for action_key, action_value in action_data.items():
                            if action_key == "full_page":
                                converted_action["fullPage"] = action_value
                            elif action_key == "settle_animations":
                                converted_action["settleAnimations"] = action_value
                            else:
                                converted_action[action_key] = action_value
                        converted_actions.append(converted_action)
                scrape_data["actions"] = converted_actions
            elif key == "parsers":
                converted_parsers = []
                for parser in value:
                    if isinstance(parser, str):
                        converted_parsers.append(parser)
                    elif isinstance(parser, dict):
                        parser_data = dict(parser)
                        if "max_pages" in parser_data:
                            parser_data["maxPages"] = parser_data.pop("max_pages")
                        # Deprecated alias from the pre-rename pageMarkdown option.
                        if "page_markdown" in parser_data:
                            parser_data.setdefault("pages", parser_data.pop("page_markdown"))
                        if "pageMarkdown" in parser_data:
                            parser_data.setdefault("pages", parser_data.pop("pageMarkdown"))
                        if "page_markers" in parser_data:
                            parser_data["pageMarkers"] = parser_data.pop("page_markers")
                        converted_parsers.append(parser_data)
                    else:
                        parser_data = parser.model_dump(exclude_none=True)
                        # Convert snake_case to camelCase for API
                        if "max_pages" in parser_data:
                            parser_data["maxPages"] = parser_data.pop("max_pages")
                        if "page_markers" in parser_data:
                            parser_data["pageMarkers"] = parser_data.pop("page_markers")
                        converted_parsers.append(parser_data)
                scrape_data["parsers"] = converted_parsers
            elif key == "location":
                if isinstance(value, dict):
                    scrape_data["location"] = value
                else:
                    scrape_data["location"] = value.model_dump(exclude_none=True)
            elif key == "tool_detail":
                scrape_data["toolDetail"] = value
            elif key == "domain_tools":
                # Only ever sent when explicitly enabled; never emit `false`.
                if value:
                    scrape_data["domainTools"] = True
            elif key == "profile":
                if isinstance(value, dict):
                    profile_data = {
                        "name": value["name"],
                        "saveChanges": value.get("save_changes", value.get("saveChanges", True)),
                    }
                else:
                    profile_data = {
                        "name": value.name,
                        "saveChanges": getattr(value, "save_changes", getattr(value, "saveChanges", True)),
                    }
                scrape_data["profile"] = profile_data
            else:
                # For fields that don't need conversion, use as-is
                scrape_data[key] = value
    
    return scrape_data
