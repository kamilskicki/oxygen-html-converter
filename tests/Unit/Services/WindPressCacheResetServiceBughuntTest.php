<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Services;

use OxyHtmlConverter\Services\WindPressCacheResetService;
use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunInSeparateProcess;
use PHPUnit\Framework\TestCase;

class WindPressCacheResetServiceBughuntTest extends TestCase
{
    #[RunInSeparateProcess]
    #[PreserveGlobalState(false)]
    public function testReportsActualWordPressCacheFlushResult(): void
    {
        eval(<<<'PHP'
namespace WindPress\WindPress {
    class Plugin {}
}
namespace {
    function wp_cache_flush(): bool {
        return $GLOBALS['__bughunt10_cache_flush_result'];
    }
}
PHP);

        $service = new WindPressCacheResetService();
        foreach ([false, true] as $success) {
            $GLOBALS['__bughunt10_cache_flush_result'] = $success;
            $result = $service->resetIfAvailable();
            self::assertTrue($result['attempted']);
            self::assertSame($success, $result['objectCacheFlushed']);
        }
    }
}
