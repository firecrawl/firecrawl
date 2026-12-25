# frozen_string_literal: true

require_relative "../test_helper"

class HttpClientSuccessBodyTest < Minitest::Test
  def client_for(body, status: 200)
    client = Firecrawl::HttpClient.new(
      api_key: "fc-test-key",
      base_url: "https://api.firecrawl.dev",
      timeout: 1,
      max_retries: 0,
      backoff_factor: 0
    )
    response = Struct.new(:code, :body).new(status.to_s, body)
    client.define_singleton_method(:perform_request) { |_uri, _request| response }
    client
  end

  def test_non_json_success_body_raises_firecrawl_error
    html = "<html><head><title>Sign in</title></head><body>Captive portal</body></html>"
    error = assert_raises(Firecrawl::FirecrawlError) { client_for(html).get("/v2/scrape") }

    assert_instance_of Firecrawl::FirecrawlError, error
    assert_equal 200, error.status_code
    assert_equal "HTTP 200 response was not valid JSON", error.message
  end

  def test_utf8_bom_json_object_parses
    utf8 = "\uFEFF{\"success\":true,\"data\":{\"markdown\":\"# Hi\"}}"
    parsed = client_for(utf8).get("/v2/scrape")
    assert_instance_of Hash, parsed
    assert_equal true, parsed["success"]
    assert_equal "# Hi", parsed.dig("data", "markdown")

    binary = "\xEF\xBB\xBF{\"ok\":true}".b
    assert_equal({ "ok" => true }, client_for(binary).get("/v2/scrape"))
  end

  def test_non_object_json_raises_firecrawl_error
    ["[1, 2]", "null", '"ok"', "123"].each do |body|
      error = assert_raises(Firecrawl::FirecrawlError) { client_for(body).get("/v2/scrape") }
      assert_instance_of Firecrawl::FirecrawlError, error
      assert_equal 200, error.status_code, "expected status 200 for #{body.inspect}"
      assert_equal "HTTP 200 response was not a JSON object", error.message
    end
  end

  def test_empty_body_returns_empty_hash
    assert_equal({}, client_for("").get("/v2/scrape"))
    assert_equal({}, client_for(nil).get("/v2/scrape"))
  end

  def test_whitespace_and_bom_whitespace_return_empty_hash
    assert_equal({}, client_for("   \n\t").get("/v2/scrape"))
    assert_equal({}, client_for("\uFEFF \n").get("/v2/scrape"))
    assert_equal({}, client_for("\xEF\xBB\xBF".b).get("/v2/scrape"))
  end

  def test_json_object_returns_hash
    body = JSON.generate(success: true, data: { markdown: "# Hello" })
    parsed = client_for(body).get("/v2/scrape")

    assert_instance_of Hash, parsed
    assert_equal true, parsed["success"]
    assert_equal "# Hello", parsed["data"]["markdown"]
  end
end
