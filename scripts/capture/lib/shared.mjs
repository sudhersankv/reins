/**
 * Shared helpers for the capture scripts: .env.local parsing (never printed),
 * tiny control-API and Flagsmith-admin clients, and the Edge launcher.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(here, "..", "..", "..");
export const ASSETS_DIR = path.join(REPO_ROOT, "docs", "assets");

/** Parse the repo-root .env.local into an object. Values are never logged. */
export function loadEnv() {
  const file = path.join(REPO_ROOT, ".env.local");
  const out = {};
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    out[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return out;
}

export function requireEnv(env, names) {
  const missing = names.filter((n) => !env[n]);
  if (missing.length > 0) {
    throw new Error(`missing in .env.local: ${missing.join(", ")}`);
  }
}

// ---------------------------------------------------------------- control API

export function controlApi({ token, actor }) {
  const base = "https://reins-control.fly.dev";
  async function req(method, path, body) {
    const headers = { authorization: `Bearer ${token}` };
    if (method !== "GET") headers["x-reins-actor"] = actor;
    if (body !== undefined) headers["content-type"] = "application/json";
    const res = await fetch(`${base}${path}`, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : {};
    if (!res.ok) {
      throw new Error(
        `control ${method} ${path} -> ${res.status}: ${data.message ?? data.error ?? text.slice(0, 200)}`,
      );
    }
    return data;
  }
  return {
    getConfig: (feature, env) =>
      req("GET", `/api/configs/${encodeURIComponent(feature)}?env=${encodeURIComponent(env)}&window=60`),
    getRollout: (id) => req("GET", `/api/rollouts/${encodeURIComponent(id)}`),
    createRollout: (feature, body) =>
      req("POST", `/api/configs/${encodeURIComponent(feature)}/rollouts`, body),
    action: (id, action) => req("POST", `/api/rollouts/${encodeURIComponent(id)}/${action}`),
  };
}

// ------------------------------------------------------------- Flagsmith admin

export function flagsmithAdmin(env) {
  const apiUrl = (env.FLAGSMITH_API_URL ?? "").replace(/\/?$/, "/");
  const key = env.FLAGSMITH_ADMIN_API_KEY;
  async function api(method, path, body) {
    const res = await fetch(`${apiUrl}${path}`, {
      method,
      headers: { authorization: `Api-Key ${key}`, "content-type": "application/json" },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`flagsmith ${method} ${path} -> ${res.status}: ${text.slice(0, 250)}`);
    }
    return text ? JSON.parse(text) : {};
  }
  async function apiList(path) {
    const out = [];
    let url = path;
    for (let page = 0; page < 10 && url !== null; page++) {
      const data = await api("GET", url);
      if (Array.isArray(data)) {
        out.push(...data);
        break;
      }
      out.push(...(data.results ?? []));
      url = data.next ?? null;
      if (url !== null && url.startsWith(apiUrl)) url = url.slice(apiUrl.length);
    }
    return out;
  }
  return { api, apiList, apiUrl };
}

// ------------------------------------------------------------------- browser

const EDGE_PATH = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";

/** Launch local Microsoft Edge via playwright-core (no browser download). */
export async function launchEdge(options = {}) {
  try {
    return await chromium.launch({ channel: "msedge", ...options });
  } catch (err) {
    console.warn(`channel "msedge" failed (${err.message.split("\n")[0]}); using explicit path`);
    return await chromium.launch({ executablePath: EDGE_PATH, ...options });
  }
}

/** Fill the console Connect screen and submit. */
export async function connectConsole(page, { baseUrl, token, actor }) {
  await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
  await page.getByLabel(/control service url/i).fill(baseUrl);
  await page.getByLabel(/admin token/i).fill(token);
  await page.getByLabel(/your name/i).fill(actor);
  await page.getByRole("button", { name: "Connect" }).click();
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
