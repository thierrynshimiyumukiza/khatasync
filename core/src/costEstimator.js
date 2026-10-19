// Data and time cost of a synchronization, shown before any data is spent.

import { wireSize } from './wire.js';

const RECENT = 5;

function successful(history) {
  return history.filter((h) => h.result === 'ok');
}

/** Average encoded size of one operation: from history, else the local log, else the server's figure. */
export function averageOpSize(history, sampleOps = [], serverAvg = null) {
  const withOps = successful(history).filter((h) => h.opsReceived > 0);
  if (withOps.length > 0) {
    const bytes = withOps.reduce((a, h) => a + h.bytesReceived, 0);
    const ops = withOps.reduce((a, h) => a + h.opsReceived, 0);
    return bytes / ops;
  }
  if (sampleOps.length > 0) return wireSize(sampleOps) / sampleOps.length;
  return serverAvg;
}

/** Bytes per millisecond measured over the most recent successful synchronizations. */
export function measuredThroughput(history) {
  const recent = successful(history)
    .filter((h) => h.durationMs > 0 && h.bytesSent + h.bytesReceived > 0)
    .slice(-RECENT);
  if (recent.length === 0) return null;
  const bytes = recent.reduce((a, h) => a + h.bytesSent + h.bytesReceived, 0);
  const ms = recent.reduce((a, h) => a + h.durationMs, 0);
  return bytes / ms;
}

/**
 * @param {object} p
 * @param {object[]} p.toSend operations selected for transfer (their size is measured)
 * @param {number} p.receiveCount operations to receive, from the clocks
 * @param {object[]} p.history synchronization history
 * @param {object[]} [p.sampleOps] local operations used to estimate size before any history exists
 * @param {number|null} [p.serverAvgOpBytes] average operation size reported by the server
 */
export function estimateCost({ toSend, receiveCount, history, sampleOps = [], serverAvgOpBytes = null }) {
  const sendBytes = wireSize(toSend);
  const avg = averageOpSize(history, sampleOps.length ? sampleOps : toSend, serverAvgOpBytes);
  const receiveBytes = receiveCount === 0 ? 0 : avg === null ? null : Math.round(avg * receiveCount);
  const throughput = measuredThroughput(history);
  const totalBytes = receiveBytes === null ? null : sendBytes + receiveBytes;
  return {
    sendCount: toSend.length,
    receiveCount,
    sendBytes,
    receiveBytes,
    totalBytes,
    // No time estimate until one synchronization has been measured.
    timeMs: throughput === null || totalBytes === null ? null : Math.round(totalBytes / throughput),
  };
}

/** All bytes one synchronization used: operations plus any photos sent or received. */
export function syncBytes(h) {
  return (h.bytesSent ?? 0) + (h.bytesReceived ?? 0) + (h.photoBytesSent ?? 0) + (h.photoBytesReceived ?? 0);
}

/** Data used today and this month. */
export function usageTotals(history, now = Date.now()) {
  const d = new Date(now);
  const dayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const monthStart = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  const sumSince = (t) =>
    history.filter((h) => h.startedAt >= t).reduce((a, h) => a + syncBytes(h), 0);
  return { todayBytes: sumSince(dayStart), monthBytes: sumSince(monthStart) };
}

export function formatBytes(bytes) {
  if (bytes === null || bytes === undefined) return 'unknown';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}
