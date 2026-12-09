<?php

namespace OxyHtmlConverter\Tests\Unit;

use OxyHtmlConverter\Contracts\ElementContractRegistry;
use OxyHtmlConverter\ElementTypes;
use PHPUnit\Framework\TestCase;

class ElementContractRegistryImageTest extends TestCase
{
    public function testImageRequiredPathFollowsTheSelectedSource(): void
    {
        $this->assertSame(['content.image.url'], ElementContractRegistry::getRequiredPropertyPaths(ElementTypes::IMAGE));
        $this->assertSame(['content.image.url'], ElementContractRegistry::getRequiredPropertyPaths(ElementTypes::IMAGE, [
            'content' => ['image' => ['from' => 'url']],
        ]));
        $this->assertSame(['content.image.media'], ElementContractRegistry::getRequiredPropertyPaths(ElementTypes::IMAGE, [
            'content' => ['image' => ['from' => 'media_library']],
        ]));
    }
}
