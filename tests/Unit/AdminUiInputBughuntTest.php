<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit;

use OxyHtmlConverter\AdminPage;
use OxyHtmlConverter\Plugin;
use PHPUnit\Framework\TestCase;

class AdminUiInputBughuntTest extends TestCase
{
    private array $originalGet;

    protected function setUp(): void
    {
        $this->originalGet = $_GET;
        $_GET = [];
        set_error_handler(static function (int $severity, string $message, string $file, int $line): never {
            throw new \ErrorException($message, 0, $severity, $file, $line);
        });
    }

    protected function tearDown(): void
    {
        restore_error_handler();
        $_GET = $this->originalGet;
    }

    public function testArrayQueryParametersAreIgnoredWithoutWarnings(): void
    {
        $plugin = (new \ReflectionClass(Plugin::class))->newInstanceWithoutConstructor();
        $_GET = ['page' => ['oxy-html-converter'], 'oxygen' => ['builder'], 'breakdance' => ['builder']];

        self::assertFalse($plugin->isToolPage());
        self::assertFalse($plugin->isOxygenBuilderRequest());
        self::assertTrue($plugin->isToolPage('tools_page_oxy-html-converter-tool'));
    }

    public function testArrayPostIdIsSkippedWithoutBreakingValidFallback(): void
    {
        $plugin = (new \ReflectionClass(Plugin::class))->newInstanceWithoutConstructor();
        $method = new \ReflectionMethod(Plugin::class, 'resolveCurrentPostId');
        $_GET = ['post' => ['42'], 'page_id' => '84'];

        self::assertSame(84, $method->invoke($plugin));
    }

    public function testArraySettingsUseDefaultModesWithoutWarnings(): void
    {
        $page = (new \ReflectionClass(AdminPage::class))->newInstanceWithoutConstructor();

        self::assertSame('native', $page->sanitizeClassHandlingMode(['windpress']));
        self::assertSame('auto', $page->sanitizeElementMappingMode(['essential']));
    }
}
