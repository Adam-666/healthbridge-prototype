// Builds the synthetic case history by running the agent over it (mode "setup").
import { buildCase } from '../lib/agent/setup.js';

export default async function handler(req, res) {
  try {
    const log = await buildCase(new Date().toISOString());
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({ log, built_at: new Date().toISOString() });
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
}
