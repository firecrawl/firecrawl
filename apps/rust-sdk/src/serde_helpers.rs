use serde::Deserialize;
use serde_json::Value;

/// Handles metadata fields that the API may return as either a string or an array of strings.
/// Arrays are joined with ", ".
pub(crate) fn deserialize_string_or_array<'de, D>(
    deserializer: D,
) -> Result<Option<String>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    match Option::<Value>::deserialize(deserializer)? {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(s)),
        // A singleton already owns the string; joining it would copy the value.
        Some(Value::Array(mut arr)) if arr.len() == 1 => Ok(arr.pop().map(|v| match v {
            Value::String(s) => s,
            other => other.to_string(),
        })),
        Some(Value::Array(arr)) => {
            let strings: Vec<String> = arr
                .into_iter()
                .map(|v| match v {
                    Value::String(s) => s,
                    other => other.to_string(),
                })
                .collect();
            if strings.is_empty() {
                Ok(None)
            } else {
                Ok(Some(strings.join(", ")))
            }
        }
        Some(other) => Ok(Some(other.to_string())),
    }
}

/// Reads a field as `T`, or as `None` when the value has another shape, such as
/// a page's own meta tag of the same name.
pub(crate) fn deserialize_or_none<'de, D, T>(deserializer: D) -> Result<Option<T>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: serde::de::DeserializeOwned,
{
    Ok(Option::<Value>::deserialize(deserializer)?
        .and_then(|value| serde_json::from_value(value).ok()))
}

#[cfg(test)]
mod tests {
    use serde::Deserialize;
    use serde_json::json;

    #[derive(Deserialize)]
    struct Helper {
        #[serde(default, deserialize_with = "super::deserialize_string_or_array")]
        field: Option<String>,
    }

    #[test]
    fn test_string_value() {
        let h: Helper = serde_json::from_value(json!({"field": "hello"})).unwrap();
        assert_eq!(h.field, Some("hello".to_string()));
    }

    #[test]
    fn test_array_value() {
        let h: Helper = serde_json::from_value(json!({"field": ["index", "follow"]})).unwrap();
        assert_eq!(h.field, Some("index, follow".to_string()));
    }

    #[test]
    fn test_null_value() {
        let h: Helper = serde_json::from_value(json!({"field": null})).unwrap();
        assert_eq!(h.field, None);
    }

    #[test]
    fn test_missing_field() {
        let h: Helper = serde_json::from_value(json!({})).unwrap();
        assert_eq!(h.field, None);
    }

    #[test]
    fn test_empty_array() {
        let h: Helper = serde_json::from_value(json!({"field": []})).unwrap();
        assert_eq!(h.field, None);
    }

    #[test]
    fn test_single_element_array() {
        let h: Helper = serde_json::from_value(json!({"field": ["noindex"]})).unwrap();
        assert_eq!(h.field, Some("noindex".to_string()));
    }

    #[test]
    fn test_singleton_array_preserves_value_representation() {
        let cases = [
            (json!([""]), ""),
            (json!(["café, 東京"]), "café, 東京"),
            (json!([null]), "null"),
            (json!([false]), "false"),
            (json!([42]), "42"),
            (json!([{"key": "value"}]), r#"{"key":"value"}"#),
            (json!([[1, "two"]]), r#"[1,"two"]"#),
        ];
        for (field, expected) in cases {
            let h: Helper = serde_json::from_value(json!({"field": field})).unwrap();
            assert_eq!(h.field.as_deref(), Some(expected));
        }
    }

    #[test]
    fn test_multiple_array_values_preserve_order_and_types() {
        let h: Helper =
            serde_json::from_value(json!({"field": ["", 4, false, null, "end"]})).unwrap();
        assert_eq!(h.field.as_deref(), Some(", 4, false, null, end"));
    }

    #[test]
    fn test_serialization_roundtrip() {
        let h: Helper = serde_json::from_value(json!({"field": "index, follow"})).unwrap();
        assert_eq!(h.field, Some("index, follow".to_string()));
    }
}
