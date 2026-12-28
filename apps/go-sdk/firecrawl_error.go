package firecrawl

import "fmt"

// RequiresAction describes an out-of-band step the API requires before the request can succeed.
type RequiresAction struct {
	// Type identifies the step, such as "accept_terms".
	Type string `json:"type"`
	// Terms names the provider whose terms must be accepted.
	Terms string `json:"terms,omitempty"`
	// Version is the terms version awaiting acceptance.
	Version string `json:"version,omitempty"`
	// URL is where the step can be completed.
	URL string `json:"url,omitempty"`
}

// ErrorDetails is the structured `details` object from an API error response.
// For a scrape whose document is still processing server-side it carries
// State "processing_continues" and the server-provided RetryAfterSeconds.
type ErrorDetails struct {
	// State is the server-side processing state, such as "processing_continues".
	State string
	// RetryAfterSeconds is the server-provided wait before re-issuing, when the
	// payload carried a finite number; nil means use the Retry-After header.
	RetryAfterSeconds *float64
	// JobID is the in-flight scrape job the server is still working on, when sent.
	JobID string
	// Status is the job status reported alongside the processing signal, when sent.
	Status string
	// EstimatedSeconds is the server's remaining-time estimate, when sent.
	EstimatedSeconds *float64
	// PagesTotal is the document's page count, when sent.
	PagesTotal *int
	// PagesProcessed is how many pages the server had finished, when sent.
	PagesProcessed *int
	// ProcessingWindowRisk reports that the document may outlive the processing
	// window (so a resume may still not finish it), when sent.
	ProcessingWindowRisk *bool
	// Raw preserves the full details object for fields not modeled above.
	Raw map[string]interface{}
}

// FirecrawlError represents an error returned by the Firecrawl API.
type FirecrawlError struct {
	// StatusCode is the HTTP status code (0 if not an HTTP error).
	StatusCode int
	// ErrorCode is the API error code, if any.
	ErrorCode string
	// Message is the human-readable error message.
	Message string
	// RequiresAction is set when the API needs an out-of-band step first, such as accepting provider terms.
	RequiresAction *RequiresAction
	// Details is the API error's structured `details` object, when present.
	Details *ErrorDetails
	// RetryAfter is the raw Retry-After response header, when the API sent one.
	RetryAfter string

	cause error
}

func (e *FirecrawlError) Error() string {
	if e.ErrorCode != "" {
		return fmt.Sprintf("firecrawl: HTTP %d [%s]: %s", e.StatusCode, e.ErrorCode, e.Message)
	}
	if e.StatusCode != 0 {
		return fmt.Sprintf("firecrawl: HTTP %d: %s", e.StatusCode, e.Message)
	}
	return fmt.Sprintf("firecrawl: %s", e.Message)
}

// Unwrap returns the transport or body-read error that caused the request to fail, if any,
// so callers can match it with errors.Is and errors.As.
func (e *FirecrawlError) Unwrap() error {
	return e.cause
}

// AuthenticationError is returned when the API key is invalid (HTTP 401).
type AuthenticationError struct {
	FirecrawlError
}

// RateLimitError is returned when the rate limit is exceeded (HTTP 429).
type RateLimitError struct {
	FirecrawlError
}

// JobTimeoutError is returned when an async job exceeds its timeout.
type JobTimeoutError struct {
	FirecrawlError
	// JobID is the ID of the timed-out job.
	JobID string
	// TimeoutSeconds is the timeout that was exceeded.
	TimeoutSeconds int
}

func (e *JobTimeoutError) Error() string {
	return fmt.Sprintf("firecrawl: job %s timed out after %d seconds", e.JobID, e.TimeoutSeconds)
}
