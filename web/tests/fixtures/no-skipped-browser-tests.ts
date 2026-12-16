import type { FullConfig, FullResult, Reporter, Suite } from '@playwright/test/reporter';

export default class NoSkippedBrowserTests implements Reporter {
  private suite?: Suite;

  onBegin(_config: FullConfig, suite: Suite) {
    this.suite = suite;
  }

  async onEnd(result: FullResult): Promise<{ status: FullResult['status'] } | undefined> {
    if (result.status !== 'passed') return;
    const tests = this.suite?.allTests() ?? [];
    const skipped = tests.filter((test) => test.outcome() === 'skipped');
    if (tests.length === 0 || skipped.length > 0) {
      console.error('The signed-in loopback check requires executed tests with no skips.');
      for (const test of skipped) console.error(`  Skipped: ${test.title}`);
      return { status: 'failed' };
    }
  }
}
