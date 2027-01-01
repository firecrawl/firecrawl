<?php

declare(strict_types=1);

namespace Firecrawl\Models;

/** Video format for supported video URLs. maxResolution caps the rendition height; omit it for best quality. */
final class VideoFormat
{
    public const RESOLUTION_144P = '144p';
    public const RESOLUTION_240P = '240p';
    public const RESOLUTION_360P = '360p';
    public const RESOLUTION_480P = '480p';
    public const RESOLUTION_720P = '720p';
    public const RESOLUTION_1080P = '1080p';
    public const RESOLUTION_1440P = '1440p';
    public const RESOLUTION_2160P = '2160p';

    public const MAX_RESOLUTIONS = [
        self::RESOLUTION_144P,
        self::RESOLUTION_240P,
        self::RESOLUTION_360P,
        self::RESOLUTION_480P,
        self::RESOLUTION_720P,
        self::RESOLUTION_1080P,
        self::RESOLUTION_1440P,
        self::RESOLUTION_2160P,
    ];

    private function __construct(
        private readonly ?string $maxResolution = null,
    ) {}

    public static function with(?string $maxResolution = null): self
    {
        if ($maxResolution !== null && !in_array($maxResolution, self::MAX_RESOLUTIONS, true)) {
            throw new \InvalidArgumentException(
                'video maxResolution must be one of ' . implode(', ', self::MAX_RESOLUTIONS),
            );
        }

        return new self($maxResolution);
    }

    /** @return array<string, mixed> */
    public function toArray(): array
    {
        return array_filter([
            'type' => 'video',
            'maxResolution' => $this->maxResolution,
        ], fn (mixed $v): bool => $v !== null);
    }

    public function getMaxResolution(): ?string
    {
        return $this->maxResolution;
    }
}
