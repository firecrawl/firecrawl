<?php

declare(strict_types=1);

namespace Firecrawl\Models;

final class ScrapeOptions
{
    /**
     * @param list<string|JsonFormat|ScreenshotFormat|QuestionFormat|HighlightsFormat|QueryFormat|VideoFormat>|null $formats Supports strings like "markdown", "audio", and "video".
     * @param array<string, string>|null   $headers
     * @param list<string>|null            $includeTags
     * @param list<string>|null            $excludeTags
     * @param list<string|PDFParser|array<string, mixed>>|null $parsers
     * @param list<array<string, mixed>>|null $actions
     * @param array{name: string, saveChanges?: bool}|null $profile Name and optional saveChanges flag.
     * @param AuditMetadata|null           $auditMetadata
     */
    private function __construct(
        private readonly ?array $formats = null,
        private readonly ?array $headers = null,
        private readonly ?array $includeTags = null,
        private readonly ?array $excludeTags = null,
        private readonly ?bool $onlyMainContent = null,
        private readonly ?int $timeout = null,
        private readonly ?int $waitFor = null,
        private readonly ?bool $mobile = null,
        private readonly ?array $parsers = null,
        private readonly ?array $actions = null,
        private readonly ?LocationConfig $location = null,
        private readonly ?bool $skipTlsVerification = null,
        private readonly ?bool $removeBase64Images = null,
        private readonly ?bool $blockAds = null,
        private readonly ?string $proxy = null,
        private readonly ?int $maxAge = null,
        private readonly ?int $minAge = null,
        private readonly ?bool $storeInCache = null,
        private readonly ?bool $lockdown = null,
        private readonly ?bool $checkPromptInjection = null,
        private readonly ?string $integration = null,
        /** @var array{name: string, saveChanges?: bool}|null */
        private readonly ?array $profile = null,
        private readonly ?bool $changeTracking = null,
        private readonly bool|RedactPIIOptions|null $redactPII = null,
        private readonly ?AuditMetadata $auditMetadata = null,
        private readonly ?bool $fastMode = null,
        private readonly ?string $useMock = null,
        private readonly ?bool $onlyCleanContent = null,
        private readonly ?bool $safeMode = null,
    ) {}

    /**
     * @param list<string|JsonFormat|ScreenshotFormat|QuestionFormat|HighlightsFormat|QueryFormat|VideoFormat>|null $formats Supports strings like "markdown", "audio", and "video".
     * @param array<string, string>|null                    $headers
     * @param list<string>|null                             $includeTags
     * @param list<string>|null                             $excludeTags
     * @param list<string|PDFParser|array<string, mixed>>|null $parsers
     * @param list<array<string, mixed>>|null               $actions
     * @param array{name: string, saveChanges?: bool}|null   $profile Name and optional saveChanges flag.
     * @param AuditMetadata|null                            $auditMetadata
     * @param bool|null                                     $checkPromptInjection Scans the page content for prompt
     *     injection with any format except rawBase64, before LLM-backed formats run. A detection fails the scrape
     *     with SCRAPE_PROMPT_INJECTION_DETECTED. Adds 4 credits when the check scans the whole page.
     * @param bool|RedactPIIOptions|null                     $redactPII Pass true to redact all entity kinds with API
     *     defaults, or a RedactPIIOptions to pick mode, entities and replacement style.
     */
    public static function with(
        ?array $formats = null,
        ?array $headers = null,
        ?array $includeTags = null,
        ?array $excludeTags = null,
        ?bool $onlyMainContent = null,
        ?int $timeout = null,
        ?int $waitFor = null,
        ?bool $mobile = null,
        ?array $parsers = null,
        ?array $actions = null,
        ?LocationConfig $location = null,
        ?bool $skipTlsVerification = null,
        ?bool $removeBase64Images = null,
        ?bool $blockAds = null,
        ?string $proxy = null,
        ?int $maxAge = null,
        ?bool $storeInCache = null,
        ?string $integration = null,
        ?bool $lockdown = null,
        ?int $minAge = null,
        ?array $profile = null,
        ?bool $changeTracking = null,
        bool|RedactPIIOptions|null $redactPII = null,
        ?AuditMetadata $auditMetadata = null,
        ?bool $checkPromptInjection = null,
        ?bool $fastMode = null,
        ?string $useMock = null,
        ?bool $onlyCleanContent = null,
        ?bool $safeMode = null,
    ): self {
        return new self(
            $formats, $headers, $includeTags, $excludeTags, $onlyMainContent,
            $timeout, $waitFor, $mobile, $parsers, $actions, $location,
            $skipTlsVerification, $removeBase64Images, $blockAds, $proxy,
            $maxAge, $minAge, $storeInCache, $lockdown, $checkPromptInjection,
            $integration, $profile, $changeTracking, $redactPII, $auditMetadata,
            $fastMode, $useMock, $onlyCleanContent, $safeMode,
        );
    }

    /** @return array<string, mixed> */
    public function toArray(): array
    {
        $data = [];

        if ($this->formats !== null) {
            $data['formats'] = array_map(
                fn (string|JsonFormat|ScreenshotFormat|QuestionFormat|HighlightsFormat|QueryFormat|VideoFormat $f): string|array =>
                    (
                        $f instanceof JsonFormat
                        || $f instanceof ScreenshotFormat
                        || $f instanceof QuestionFormat
                        || $f instanceof HighlightsFormat
                        || $f instanceof QueryFormat
                        || $f instanceof VideoFormat
                    ) ? $f->toArray() : $f,
                $this->formats,
            );
        }

        if ($this->changeTracking === true) {
            $formats = $data['formats'] ?? [];
            $hasFormat = static fn (string $type): bool => array_filter(
                $formats,
                static fn (string|array $f): bool => (is_array($f) ? ($f['type'] ?? null) : $f) === $type,
            ) !== [];
            if (!$hasFormat('markdown')) {
                $formats[] = 'markdown';
            }
            if (!$hasFormat('changeTracking')) {
                $formats[] = 'changeTracking';
            }
            $data['formats'] = $formats;
        }

        $fields = [
            'headers' => $this->headers,
            'includeTags' => $this->includeTags,
            'excludeTags' => $this->excludeTags,
            'onlyMainContent' => $this->onlyMainContent,
            'timeout' => $this->timeout,
            'waitFor' => $this->waitFor,
            'mobile' => $this->mobile,
            'parsers' => $this->parsers === null ? null : array_map(
                fn (mixed $parser): mixed => $parser instanceof PDFParser ? $parser->toArray() : $parser,
                $this->parsers,
            ),
            'actions' => $this->actions,
            'location' => $this->location?->toArray(),
            'skipTlsVerification' => $this->skipTlsVerification,
            'removeBase64Images' => $this->removeBase64Images,
            'blockAds' => $this->blockAds,
            'proxy' => $this->proxy,
            'maxAge' => $this->maxAge,
            'minAge' => $this->minAge,
            'storeInCache' => $this->storeInCache,
            'lockdown' => $this->lockdown,
            'checkPromptInjection' => $this->checkPromptInjection,
            'integration' => $this->integration,
            'profile' => $this->profile,
            'redactPII' => $this->redactPII instanceof RedactPIIOptions
                ? $this->redactPII->toArray()
                : $this->redactPII,
            'auditMetadata' => $this->auditMetadata?->toArray(),
            'fastMode' => $this->fastMode,
            'useMock' => $this->useMock,
            'onlyCleanContent' => $this->onlyCleanContent,
            'safeMode' => $this->safeMode,
        ];

        foreach ($fields as $key => $value) {
            if ($value !== null) {
                $data[$key] = $value;
            }
        }

        return $data;
    }

    /** @return list<string|JsonFormat|ScreenshotFormat|QuestionFormat|HighlightsFormat|QueryFormat|VideoFormat>|null */
    public function getFormats(): ?array
    {
        return $this->formats;
    }

    /** @return array<string, string>|null */
    public function getHeaders(): ?array
    {
        return $this->headers;
    }

    /** @return list<string>|null */
    public function getIncludeTags(): ?array
    {
        return $this->includeTags;
    }

    /** @return list<string>|null */
    public function getExcludeTags(): ?array
    {
        return $this->excludeTags;
    }

    public function getOnlyMainContent(): ?bool
    {
        return $this->onlyMainContent;
    }

    public function getTimeout(): ?int
    {
        return $this->timeout;
    }

    public function getWaitFor(): ?int
    {
        return $this->waitFor;
    }

    public function getMobile(): ?bool
    {
        return $this->mobile;
    }

    public function getRedactPII(): bool|RedactPIIOptions|null
    {
        return $this->redactPII;
    }

    /** @return list<string|PDFParser|array<string, mixed>>|null */
    public function getParsers(): ?array
    {
        return $this->parsers;
    }

    /** @return list<array<string, mixed>>|null */
    public function getActions(): ?array
    {
        return $this->actions;
    }

    public function getLocation(): ?LocationConfig
    {
        return $this->location;
    }

    public function getSkipTlsVerification(): ?bool
    {
        return $this->skipTlsVerification;
    }

    public function getRemoveBase64Images(): ?bool
    {
        return $this->removeBase64Images;
    }

    public function getBlockAds(): ?bool
    {
        return $this->blockAds;
    }

    public function getProxy(): ?string
    {
        return $this->proxy;
    }

    public function getMaxAge(): ?int
    {
        return $this->maxAge;
    }

    public function getStoreInCache(): ?bool
    {
        return $this->storeInCache;
    }

    public function getLockdown(): ?bool
    {
        return $this->lockdown;
    }

    public function getCheckPromptInjection(): ?bool
    {
        return $this->checkPromptInjection;
    }

    public function getIntegration(): ?string
    {
        return $this->integration;
    }

    public function getMinAge(): ?int
    {
        return $this->minAge;
    }

    /** @return array{name: string, saveChanges?: bool}|null */
    public function getProfile(): ?array
    {
        return $this->profile;
    }

    public function getChangeTracking(): ?bool
    {
        return $this->changeTracking;
    }

    public function getAuditMetadata(): ?AuditMetadata
    {
        return $this->auditMetadata;
    }

    public function getFastMode(): ?bool
    {
        return $this->fastMode;
    }

    public function getUseMock(): ?string
    {
        return $this->useMock;
    }

    public function getOnlyCleanContent(): ?bool
    {
        return $this->onlyCleanContent;
    }

    public function getSafeMode(): ?bool
    {
        return $this->safeMode;
    }
}
