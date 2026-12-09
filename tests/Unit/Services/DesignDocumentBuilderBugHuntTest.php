<?php

declare(strict_types=1);

namespace OxyHtmlConverter\Tests\Unit\Services;

use OxyHtmlConverter\Services\DesignDocumentBuilder;
use PHPUnit\Framework\TestCase;

class DesignDocumentBuilderBugHuntTest extends TestCase
{
    public function testModernColorTokensRetainChannelSeparators(): void
    {
        $tokens = (new DesignDocumentBuilder())->build(
            '<style>.card { color: rgb(255 0 0 / .5); background-color: hsl(120 50% 25% / .8); border-color: rgba(1, 2, 3, .4); }</style><div class="card">Card</div>',
            []
        )['tokens']['colors'];

        self::assertEqualsCanonicalizing(['rgb(255 0 0/.5)', 'hsl(120 50% 25%/.8)', 'rgba(1,2,3,.4)'], array_column($tokens, 'value'));
    }
}
