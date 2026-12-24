defmodule Firecrawl.MonitorPaginationErrorTest do
  use ExUnit.Case

  @next_url "https://api.firecrawl.dev/v2/monitor/mon-1/checks/chk-1/pages?skip=1"

  defp json_response(status, body) do
    Req.Response.new(
      status: status,
      headers: %{"content-type" => ["application/json"]},
      body: Jason.encode!(body)
    )
  end

  defp first_page(request) do
    {request,
     json_response(200, %{
       "success" => true,
       "data" => %{
         "id" => "chk-1",
         "pages" => [%{"url" => "https://a.example"}],
         "next" => @next_url
       }
     })}
  end

  defp adapter_second_page_fails(status) do
    fn request ->
      case request.url.path do
        "/v2/monitor/mon-1/checks/chk-1" ->
          first_page(request)

        "/v2/monitor/mon-1/checks/chk-1/pages" ->
          {request,
           json_response(status, %{"success" => false, "error" => "upstream unavailable"})}
      end
    end
  end

  defp adapter_second_page_transport_error do
    fn request ->
      case request.url.path do
        "/v2/monitor/mon-1/checks/chk-1" ->
          first_page(request)

        "/v2/monitor/mon-1/checks/chk-1/pages" ->
          {request, %Mint.TransportError{reason: :timeout}}
      end
    end
  end

  test "get_monitor_check returns an error when a later page returns 503" do
    assert {:error, %Firecrawl.Error{status: 503}} =
             Firecrawl.get_monitor_check("mon-1", "chk-1", [],
               api_key: "test-key",
               adapter: adapter_second_page_fails(503),
               retry: false
             )
  end

  test "get_monitor_check! raises when a later page returns 503" do
    assert_raise Firecrawl.Error, fn ->
      Firecrawl.get_monitor_check!("mon-1", "chk-1", [],
        api_key: "test-key",
        adapter: adapter_second_page_fails(503),
        retry: false
      )
    end
  end

  test "get_monitor_check returns an error when a later page request fails in transport" do
    assert {:error, _} =
             Firecrawl.get_monitor_check("mon-1", "chk-1", [],
               api_key: "test-key",
               adapter: adapter_second_page_transport_error(),
               retry: false
             )
  end
end
