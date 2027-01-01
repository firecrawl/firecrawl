package firecrawl

import (
	"context"
	"errors"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"
)

// Auto-resume bounds: a resume only ever follows the server's explicit
// "processing continues" signal, and stops after this many resumes or this
// much total sleeping — whichever comes first. Mirrors the JS and Python SDKs.
const (
	resumeMaxAttempts   = 5
	resumeMaxTotalWait  = 20 * time.Minute
	resumeMinDelay      = 5 * time.Second
	resumeMaxDelay      = 10 * time.Minute
	resumeDefaultDelay  = 60 * time.Second
	scrapeTimeoutCode   = "SCRAPE_TIMEOUT"
	processingContinues = "processing_continues"
)

// scrapeRequestContext bounds one scrape HTTP attempt. The server-side Timeout
// may exceed the default 5-minute scrape wall; the client must wait that long
// plus headroom so the processing_continues signal is not lost to a local abort.
func scrapeRequestContext(ctx context.Context, opts *ScrapeOptions) (context.Context, context.CancelFunc) {
	timeout := defaultTimeout
	if opts != nil && opts.Timeout != nil && *opts.Timeout > 0 {
		requested := time.Duration(*opts.Timeout)*time.Second + defaultTimeout - 5*time.Minute
		if requested > timeout {
			timeout = requested
		}
	}
	return context.WithTimeout(ctx, timeout)
}

// processingContinuesDelay returns the delay to sleep before re-issuing a
// scrape whose document is still processing server-side, or ok=false for every
// other error. Only an HTTP 408 carrying code SCRAPE_TIMEOUT and
// details.state == "processing_continues" qualifies; the retry re-issues the
// same request and attaches to the in-flight job instead of restarting it.
func processingContinuesDelay(err error) (time.Duration, bool) {
	var fe *FirecrawlError
	if !errors.As(err, &fe) {
		return 0, false
	}
	if fe.StatusCode != http.StatusRequestTimeout || fe.ErrorCode != scrapeTimeoutCode {
		return 0, false
	}
	if fe.Details == nil || fe.Details.State != processingContinues {
		return 0, false
	}
	return clampResumeDelay(resumeDelaySeconds(fe)), true
}

// resumeDelaySeconds picks the wait the server asked for: details.retryAfterSeconds
// when it is a finite number, else a numeric Retry-After header, else 60 seconds.
func resumeDelaySeconds(fe *FirecrawlError) float64 {
	if fe.Details != nil && fe.Details.RetryAfterSeconds != nil {
		if v := *fe.Details.RetryAfterSeconds; !math.IsNaN(v) && !math.IsInf(v, 0) {
			return v
		}
	}
	if v, err := strconv.ParseFloat(strings.TrimSpace(fe.RetryAfter), 64); err == nil && !math.IsNaN(v) && !math.IsInf(v, 0) {
		return v
	}
	return resumeDefaultDelay.Seconds()
}

// clampResumeDelay bounds a server-provided delay to [5s, 10min]. Comparing in
// seconds first keeps huge values from overflowing a time.Duration.
func clampResumeDelay(seconds float64) time.Duration {
	if math.IsNaN(seconds) || seconds < resumeMinDelay.Seconds() {
		return resumeMinDelay
	}
	if seconds > resumeMaxDelay.Seconds() {
		return resumeMaxDelay
	}
	return time.Duration(seconds * float64(time.Second))
}

// resumeSleep waits for d or until ctx is done, whichever comes first. It is a
// variable so tests can observe and shorten the waits.
var resumeSleep = func(ctx context.Context, d time.Duration) error {
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}
