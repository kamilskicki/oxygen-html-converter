<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Services;

use DOMDocument;
use OxyHtmlConverter\Services\AssetNormalizationService;
use PHPUnit\Framework\TestCase;

final class AssetNormalizationBughuntRegressionTest extends TestCase
{
    public function testUrlTextInsideCommentsAndStringsIsNotAnAsset(): void
    {
        $document = new DOMDocument();
        $document->loadHTML('<div></div>');
        $service = new AssetNormalizationService();
        $css = <<<'CSS'
/* url("https://cdn.example.test/comment.png?Expires=60") */
.label::before { content: 'url("https://cdn.example.test/text.png?Expires=60")'; }
/* @import "https://cdn.example.test/comment.css?Expires=60"; */
.label::after { content: '@import "https://cdn.example.test/text.css?Expires=60";'; }
.card { background-image: url("https://cdn.example.test/real.png?Expires=60"); }
CSS;
        $report = $service->buildReport($document, $css);

        self::assertSame(['https://cdn.example.test/real.png?Expires=60'], array_column($report['assets'], 'source'));
        self::assertSame(str_replace('url("https://cdn.example.test/real.png?Expires=60")', 'url("")', $css), $service->sanitizeCss($css, $report));

        // Even a separately rejected source must not change display text or comments.
        $report['assets'][] = ['source' => 'https://cdn.example.test/text.png?Expires=60', 'status' => 'rejected'];
        $report['assets'][] = ['source' => 'https://cdn.example.test/comment.css?Expires=60', 'status' => 'rejected'];
        self::assertSame(str_replace('url("https://cdn.example.test/real.png?Expires=60")', 'url("")', $css), $service->sanitizeCss($css, $report));
    }

    public function testProtocolRelativeUrlsReceiveExternalAssetPolicy(): void
    {
        $document = new DOMDocument();
        $document->loadHTML('<img src="//cdn.example.test/hero.png"><img src="/uploads/local.png">');
        $service = new AssetNormalizationService();
        $css = '.card { background-image: url("//cdn.example.test/bg.png?Expires=60"); }';
        $report = $service->buildReport($document, $css);
        $statuses = array_column($report['assets'], 'status', 'source');

        self::assertSame('manual_follow_up', $statuses['//cdn.example.test/hero.png']);
        self::assertSame('rejected', $statuses['//cdn.example.test/bg.png?Expires=60']);
        self::assertSame('stable_reference', $statuses['/uploads/local.png']);
        self::assertSame('.card { background-image: url(""); }', $service->sanitizeCss($css, $report));
    }
}
