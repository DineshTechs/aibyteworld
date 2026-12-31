import { addProductBox } from '../services/wiseguide/productBox.js';
import { logger } from '../config/logger.js';
import { Article, Category, ResearchJob, User } from '../models/index.js';
import { logActivity } from '../services/activityService.js';
import { JobCancelled, runPipeline } from '../services/ai/pipeline.js';
import { AiError } from '../integrations/ai/errors.js';
import { applyAutopilotGate } from '../services/autopilot/gate.js';
import { notifyAutopilotPublished, notifyFailed, notifyHeld, notifyProblems, notifyRefreshReady, notifyReview, notifyStarted } from '../services/telegram/bot.js';

const STALE_MS = 15 * 60 * 1000;
let busy = false;

// Provider outages that usually pass ("high demand", 5xx, timeouts, rate
// limits): the job waits 10, then 30, then 60 minutes and goes on from the
// step that failed, instead of failing.
export const RETRY_MINUTES = [10, 30, 60];
export const passingError = (err) => err instanceof AiError && err.retryable && ['server', 'timeout', 'network', 'rate_limit'].includes(err.code);

// Claims the oldest queued job atomically, so two processes never run the same job.
export async function claimNextJob() {
  return ResearchJob.findOneAndUpdate(
    { status: 'queued', $or: [{ retryAt: null }, { retryAt: { $lte: new Date() } }] },
    { $set: { status: 'running', lockedAt: new Date(), error: '' } },
    { sort: { createdAt: 1 }, new: true },
  );
}

// Telegram: "Writing started" (or resumed after a restart). Never throws.
async function announceStart(job) {
  try {
    const resumed = (job.steps || []).some((x) => x.status === 'completed');
    const cat = job.input?.category ? await Category.findById(job.input.category, 'name').lean() : null;
    const by = job.autopilot?.enabled || !job.createdBy ? null : await User.findById(job.createdBy, 'name').lean();
    await notifyStarted(job, { resumed, categoryName: cat?.name || '', byName: by?.name || '' });
  } catch (err) {
    logger.warn({ err: err.message }, 'Telegram start notice failed');
  }
}

export async function runJob(job) {
  await announceStart(job);
  try {
    await runPipeline(job._id);
    // A post that features a WiseGuide product always gets its product box and link.
    await addProductBox(job._id).catch((err) => logger.warn({ err: err.message }, 'WiseGuide product box could not be added'));
    let gate = null;
    if (job.autopilot?.enabled) {
      try {
        gate = await applyAutopilotGate(job._id);
      } catch (err) {
        logger.error({ job: String(job._id), err: err.message }, 'Autopilot quality gate failed; the article stays pending approval');
      }
    }
    // Telegram: tell the admins what happened (never throws).
    const done = await ResearchJob.findById(job._id).select('article warnings switches input').lean();
    const article = done?.article ? await Article.findById(done.article) : null;
    if (article && job.input?.refreshOf) {
      if (article.refresh) await notifyRefreshReady(article);
    } else if (article && job.autopilot?.enabled) {
      if (gate?.published) await notifyAutopilotPublished(article);
      else if (article.status === 'pending_approval') await notifyHeld(article, gate?.reasons?.length ? gate.reasons : ['the quality checks could not run']);
    } else if (article?.status === 'pending_approval') {
      await notifyReview(article);
    }
    // Anything that went wrong on the way (provider switches, missing photos...).
    if (done) await notifyProblems(done, article?.title);
  } catch (err) {
    const cancelled = err instanceof JobCancelled;
    const tries = job.retries || 0;
    if (!cancelled && passingError(err) && tries < RETRY_MINUTES.length) {
      const retryAt = new Date(Date.now() + RETRY_MINUTES[tries] * 60000);
      await ResearchJob.updateOne({ _id: job._id }, { $set: { status: 'queued', retryAt, error: `Waiting to try again: ${err.message}`.slice(0, 500) }, $inc: { retries: 1 }, $unset: { lockedAt: 1 } });
      logger.warn({ job: String(job._id), err: err.message, retryAt }, 'AI job will try again');
      await notifyFailed(`${job.autopilot?.enabled ? 'Autopilot' : 'AI'} article "${job.input?.topic || ''}" paused: ${err.message}\nIt will try again in ${RETRY_MINUTES[tries]} minutes (attempt ${tries + 2} of ${RETRY_MINUTES.length + 1}), carrying on from where it stopped.`);
      return;
    }
    await ResearchJob.updateOne(
      { _id: job._id },
      { $set: { status: cancelled ? 'cancelled' : 'failed', error: cancelled ? '' : err.message, finishedAt: new Date() }, $unset: { lockedAt: 1 } },
    );
    if (!cancelled) {
      logger.error({ job: String(job._id), err: err.message }, 'AI job failed');
      await logActivity({ user: { _id: job.createdBy, name: 'AI Content Studio' } }, 'ai.job_failed', { entityType: 'ResearchJob', entityId: job._id, summary: `AI job failed: ${err.message}`.slice(0, 300) });
      await notifyFailed(`${job.autopilot?.enabled ? 'Autopilot' : 'AI'} article failed: "${job.input?.topic || ''}"\n${err.message}`);
    }
  }
}

export async function processQueueOnce() {
  if (busy) return false;
  busy = true;
  try {
    const job = await claimNextJob();
    if (!job) return false;
    await runJob(job);
    return true;
  } finally {
    busy = false;
  }
}

// Jobs left "running" by a crash or restart go back in the queue and resume
// from their first unfinished step.
export async function requeueStaleJobs() {
  const res = await ResearchJob.updateMany(
    { status: 'running', $or: [{ lockedAt: { $lt: new Date(Date.now() - STALE_MS) } }, { lockedAt: { $exists: false } }] },
    { $set: { status: 'queued' } },
  );
  return res.modifiedCount;
}

export function startAiJobRunner(intervalMs = 3000) {
  // On startup this process cannot be running any job yet, so every "running" job is stale.
  ResearchJob.updateMany({ status: 'running' }, { $set: { status: 'queued' } })
    .then((r) => r.modifiedCount && logger.info({ jobs: r.modifiedCount }, 'Resuming interrupted AI jobs'))
    .catch((err) => logger.error({ err }, 'Could not requeue AI jobs'));
  const timer = setInterval(() => {
    processQueueOnce().catch((err) => logger.error({ err }, 'AI job runner tick failed'));
  }, intervalMs);
  const staleTimer = setInterval(() => requeueStaleJobs().catch(() => {}), 60000);
  timer.unref();
  staleTimer.unref();
  return () => {
    clearInterval(timer);
    clearInterval(staleTimer);
  };
}
