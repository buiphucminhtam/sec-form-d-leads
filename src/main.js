import { Actor, log } from 'apify';
import { runPipeline } from './pipeline.js';

await Actor.init();

const input = (await Actor.getInput()) ?? {};

const isAtHome = typeof Actor.isAtHome === 'function' ? Actor.isAtHome() : false;
const isPayingEnv = process.env.APIFY_USER_IS_PAYING;
const isPayingUser = isAtHome
    ? isPayingEnv === '1'
    : (isPayingEnv === undefined ? true : isPayingEnv !== '0');

const safeCharge = async (eventName, count) => {
    if (typeof Actor.charge !== 'function') {
        if (isAtHome) {
            throw new Error(`Actor.charge is unavailable on platform for event ${eventName}`);
        }
        return { eventChargeLimitReached: false, chargedCount: 0 };
    }
    try {
        return await Actor.charge({ eventName, count });
    } catch (err) {
        if (isAtHome) {
            throw err;
        }
        log.warning(`Charge skipped locally for ${eventName}: ${err.message}`);
        return { eventChargeLimitReached: false, chargedCount: 0 };
    }
};

const summary = await runPipeline(input, {
    isPayingUser,
    log,
    onResult: async (row) => {
        await Actor.pushData(row);
    },
    onCharge: safeCharge,
});

await Actor.setValue('SUMMARY', {
    formsRequested: summary.formsRequested,
    keywords: summary.keywords,
    daysBack: summary.daysBack,
    maxResults: summary.maxResults,
    byForm: summary.byForm,
    upstreamTotalHits: summary.upstreamTotalHits,
    totalFound: summary.totalFound,
    totalReturned: summary.totalReturned,
    errors: summary.errors,
    charges: summary.charges,
    stoppedEarly: summary.stoppedEarly,
    completedAt: new Date().toISOString(),
});

log.info(`Completed: returned=${summary.totalReturned}, totalFound=${summary.totalFound}, upstreamTotalHits=${summary.upstreamTotalHits}, byForm=${JSON.stringify(summary.byForm)}, errors=${summary.errors.length}`);

if (summary.errors.length > 0 && summary.totalReturned === 0) {
    const errorSummary = summary.errors.map((e) => `${e.formGroup}: ${e.message}`).join('; ').slice(0, 300);
    await Actor.fail(`Run failed with ${summary.errors.length} error(s) and 0 leads: ${errorSummary}`);
} else {
    if (summary.errors.length > 0 && typeof Actor.setStatusMessage === 'function') {
        const failedGroups = [...new Set(summary.errors.map((e) => e.formGroup))].join(', ');
        await Actor.setStatusMessage(`Partial success: returned ${summary.totalReturned} lead(s); failed group(s): ${failedGroups}`);
    }
    await Actor.exit();
}
