# Build stage
FROM golang:1.27-alpine AS builder

# Install build dependencies
RUN apk add --no-cache git

# Set working directory
WORKDIR /app/go-html-to-md-service

# Copy go mod files
COPY api/sharedLibs/go-html-to-md/go.mod /app/api/sharedLibs/go-html-to-md/
COPY go-html-to-md-service/go.mod go-html-to-md-service/go.sum ./

# Download dependencies
RUN go mod download

# Copy source code
COPY api/sharedLibs/go-html-to-md/markdown /app/api/sharedLibs/go-html-to-md/markdown
COPY go-html-to-md-service/*.go ./

# Build the application
RUN CGO_ENABLED=0 GOOS=linux go build -a -installsuffix cgo -o html-to-markdown-service .

# Final stage
FROM alpine:latest

# Install ca-certificates for HTTPS requests
RUN apk --no-cache add ca-certificates

WORKDIR /root/

# Copy the binary from builder
COPY --from=builder /app/go-html-to-md-service/html-to-markdown-service .

# Expose port
EXPOSE 8080

# Health check
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:8080/health || exit 1

# Run the application
CMD ["./html-to-markdown-service"]
