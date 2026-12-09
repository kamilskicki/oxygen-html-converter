<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Services;

use OxyHtmlConverter\Report\ConversionReport;
use OxyHtmlConverter\Services\FrameworkDetector;
use PHPUnit\Framework\TestCase;

class FrameworkDetectorBughuntTest extends TestCase
{
    public function testGenericDataAttributesDoNotImplyStimulus(): void
    {
        $detector = new FrameworkDetector(new ConversionReport());
        $node = (new \DOMDocument())->createElement('button');
        $node->setAttribute('data-target', '#modal');
        $node->setAttribute('data-action', 'delete');
        self::assertFalse($detector->hasStimulusAttributes($node));
        self::assertSame([], $detector->detect($node));
    }

    public function testStimulusDescriptorsRemainRecognized(): void
    {
        $detector = new FrameworkDetector(new ConversionReport());
        foreach ([['data-action', 'click->gallery#next'], ['data-action', 'gallery#next'], ['data-target', 'gallery.slide'], ['data-controller', 'gallery']] as [$name, $value]) {
            $node = (new \DOMDocument())->createElement('button');
            $node->setAttribute($name, $value);
            self::assertTrue($detector->hasStimulusAttributes($node), $value);
        }
    }

    public function testHtmxDataPrefixedAttributesAreRecognized(): void
    {
        $detector = new FrameworkDetector(new ConversionReport());
        $node = (new \DOMDocument())->createElement('button');
        $node->setAttribute('data-hx-post', '/clicked');
        self::assertTrue($detector->hasHtmxAttributes($node));
        self::assertTrue($detector->isFrameworkAttribute('data-hx-post'));
        self::assertSame(['HTMX'], $detector->detect($node));
    }
}
