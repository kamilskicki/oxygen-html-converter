<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Services;

use DOMDocument;
use OxyHtmlConverter\Services\NormalizedHtml;
use PHPUnit\Framework\TestCase;

final class NormalizedHtmlRegressionTest extends TestCase
{
    public function testPreservedSourceHintsAreNotCountedAsRemovedArtifacts(): void
    {
        $document = new DOMDocument();
        $root = $document->createElement('body');
        $document->appendChild($root);
        $normalized = new NormalizedHtml('', $document, $root, '', [], [], [], issues: [
            ['type' => 'source_artifact_attribute', 'action' => 'removed'],
            ['type' => 'source_artifact_attribute', 'action' => 'reported'],
        ]);

        self::assertSame(1, $normalized->normalizationReport()['summary']['sourceArtifactsRemoved']);
        self::assertSame(2, $normalized->normalizationReport()['summary']['issues']);
    }
}
