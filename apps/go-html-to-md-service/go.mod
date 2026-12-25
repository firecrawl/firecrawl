module github.com/firecrawl/go-html-to-md-service

go 1.26.0

require (
	github.com/firecrawl/firecrawl/apps/api/sharedLibs/go-html-to-md v0.0.0
	github.com/firecrawl/html-to-markdown v0.0.0-20260312013131-1af9901a5d61
	github.com/gorilla/mux v1.8.1
	github.com/rs/zerolog v1.35.1
)

require (
	github.com/PuerkitoBio/goquery v1.10.3 // indirect
	github.com/andybalholm/cascadia v1.3.3 // indirect
	github.com/kr/text v0.2.0 // indirect
	github.com/mattn/go-colorable v0.1.14 // indirect
	github.com/mattn/go-isatty v0.0.20 // indirect
	github.com/rogpeppe/go-internal v1.6.1 // indirect
	golang.org/x/net v0.63.0 // indirect
	golang.org/x/sys v0.50.0 // indirect
	gopkg.in/yaml.v2 v2.4.0 // indirect
)

replace github.com/JohannesKaufmann/html-to-markdown => github.com/firecrawl/html-to-markdown v0.0.0-20260305014655-0ec744e89d3c

replace github.com/firecrawl/firecrawl/apps/api/sharedLibs/go-html-to-md => ../api/sharedLibs/go-html-to-md
