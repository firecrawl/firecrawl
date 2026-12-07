# frozen_string_literal: true

module Firecrawl
  module Models
    # Question format for asking a question about page content.
    class QuestionFormat
      attr_reader :question

      def initialize(question:)
        @question = question
      end

      def to_h
        {
          "type" => "question",
          "question" => question,
        }
      end

      def type
        "question"
      end
    end

    # Highlights format for extracting direct highlights from page content.
    class HighlightsFormat
      attr_reader :query

      def initialize(query:)
        @query = query
      end

      def to_h
        {
          "type" => "highlights",
          "query" => query,
        }
      end

      def type
        "highlights"
      end
    end

    # JSON format for extracting structured data from page content using a schema.
    #
    # check_prompt_injection is deprecated: use ScrapeOptions#check_prompt_injection
    # or ParseOptions#check_prompt_injection.
    class JsonFormat
      attr_reader :schema, :prompt, :check_prompt_injection

      def initialize(schema: nil, prompt: nil, check_prompt_injection: nil)
        @schema = schema
        @prompt = prompt
        @check_prompt_injection = check_prompt_injection
      end

      def to_h
        {
          "type" => "json",
          "schema" => schema,
          "prompt" => prompt,
          "checkPromptInjection" => check_prompt_injection,
        }.compact
      end

      def type
        "json"
      end
    end

    # Video format for supported video URLs. max_resolution caps the rendition
    # height; omit it for best quality.
    class VideoFormat
      MAX_RESOLUTIONS = %w[144p 240p 360p 480p 720p 1080p 1440p 2160p].freeze

      attr_reader :max_resolution

      def initialize(max_resolution: nil)
        unless max_resolution.nil? || MAX_RESOLUTIONS.include?(max_resolution)
          raise ArgumentError, "video max_resolution must be one of #{MAX_RESOLUTIONS.join(", ")}"
        end

        @max_resolution = max_resolution
      end

      def to_h
        {
          "type" => "video",
          "maxResolution" => max_resolution,
        }.compact
      end

      def type
        "video"
      end
    end

    # Deprecated query format for asking a question about page content.
    class QueryFormat
      MODE_FREEFORM = "freeform"
      MODE_DIRECT_QUOTE = "directQuote"

      attr_reader :prompt, :mode

      def initialize(prompt:, mode: nil)
        unless mode.nil? || [MODE_FREEFORM, MODE_DIRECT_QUOTE].include?(mode)
          raise ArgumentError, "query mode must be 'freeform' or 'directQuote'"
        end

        @prompt = prompt
        @mode = mode
      end

      def to_h
        {
          "type" => "query",
          "prompt" => prompt,
          "mode" => mode,
        }.compact
      end

      def type
        "query"
      end
    end
  end
end
