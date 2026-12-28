import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { BastillaMitekEngine } from './bastillaMitek.ts';
import { renderLocalGraphicImage } from './localImageRenderer.ts';
import {
  isDangerousMediaReference,
  MEDIA_ID_RE,
  PrivateMediaVault,
  sniffSafeImageFormat,
} from './mediaVault.ts';
import { executeMitekTool, MITEK_ALL_TOOLS, MITEK_VISION_MEDIA_TOOLS } from './mitekTools.ts';
import { VisionMediaBridgeService } from './visionMediaBridge.ts';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vision-media-bridge-test-'));

after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('REAL VISION + MEDIA BRIDGE — LocalImageRenderer', () => {
  it('renders real PNG, JPEG, and WebP graphics locally with valid magic headers and dimensions', async () => {
    const png = await renderLocalGraphicImage({
      kind: 'bar_chart',
      title: 'DIAGNOSTYKA 2810',
      subtitle: 'POMIAR LOKALNY',
      format: 'png',
      width: 720,
      height: 420,
      labels: ['CPU', 'GPU', 'RAM', 'VPN'],
      values: [42, 88, 61, 99],
      unit: '%',
    });
    assert.equal(png.mimeType, 'image/png');
    assert.equal(png.ext, '.png');
    const sniffPng = sniffSafeImageFormat(png.buffer);
    assert.ok(sniffPng, 'PNG magic bytes must verify');
    assert.equal(sniffPng.mimeType, 'image/png');
    assert.equal(sniffPng.width, 720);
    assert.equal(sniffPng.height, 420);

    const jpg = await renderLocalGraphicImage({
      kind: 'line_chart',
      title: 'TREND SYGNALU',
      format: 'jpeg',
      width: 640,
      height: 360,
      labels: ['T1', 'T2', 'T3', 'T4'],
      values: [12, 34, 28, 76],
    });
    assert.equal(jpg.mimeType, 'image/jpeg');
    assert.equal(jpg.ext, '.jpg');
    const sniffJpg = sniffSafeImageFormat(jpg.buffer);
    assert.ok(sniffJpg, 'JPEG magic bytes must verify');
    assert.equal(sniffJpg.mimeType, 'image/jpeg');
    assert.equal(sniffJpg.width, 640);
    assert.equal(sniffJpg.height, 360);

    const webp = await renderLocalGraphicImage({
      kind: 'diagram',
      title: 'ARCHITEKTURA BRIDGE',
      format: 'webp',
      width: 680,
      height: 380,
      nodes: [
        { id: 'u', label: 'USER', sublabel: 'VPN E2E' },
        { id: 'v', label: 'VISION', sublabel: 'SCOUT' },
        { id: 'g', label: 'GPT-OSS', sublabel: '20B' },
      ],
      edges: [
        { from: 'u', to: 'v', label: 'IMG' },
        { from: 'v', to: 'g', label: 'DESC' },
      ],
    });
    assert.equal(webp.mimeType, 'image/webp');
    assert.equal(webp.ext, '.webp');
    const sniffWebp = sniffSafeImageFormat(webp.buffer);
    assert.ok(sniffWebp, 'WebP magic bytes must verify');
    assert.equal(sniffWebp.mimeType, 'image/webp');
    assert.equal(sniffWebp.width, 680);
    assert.equal(sniffWebp.height, 380);
  });
});

describe('REAL VISION + MEDIA BRIDGE — PrivateMediaVault security & persistence', () => {
  it('blocks SVG, HTML, scripts, and disguised non-image payloads', async () => {
    const vault = new PrivateMediaVault(tmpDir);
    const svgBuf = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    const htmlBuf = Buffer.from('<!doctype html><html><body><script>alert(1)</script></body></html>');
    const fakePngBuf = Buffer.from('NOT_A_REAL_PNG_FILE_1234567890');

    assert.equal(sniffSafeImageFormat(svgBuf), null);
    assert.equal(sniffSafeImageFormat(htmlBuf), null);
    assert.equal(sniffSafeImageFormat(fakePngBuf), null);

    await assert.rejects(
      () =>
        vault.storeImage({
          buffer: svgBuf,
          fileName: 'evil.svg',
          createdBy: 'user',
          ownerTunnelId: 'tun-a',
          sourceKind: 'upload',
        }),
      /zweryfikowane obrazy PNG, JPEG lub WebP/i
    );

    await assert.rejects(
      () =>
        vault.storeImage({
          buffer: htmlBuf,
          fileName: 'disguised.png',
          createdBy: 'user',
          ownerTunnelId: 'tun-a',
          sourceKind: 'upload',
        }),
      /zweryfikowane obrazy PNG, JPEG lub WebP/i
    );
  });

  it('blocks path traversal, secrets (.env), file:// and external URLs', () => {
    for (const bad of [
      '../.env',
      '../../etc/passwd',
      '.env.local',
      'file:///etc/passwd',
      'https://evil.example/img.png',
      'http://169.254.169.254/latest/meta-data/',
      'javascript:alert(1)',
      '<svg onload=alert(1)>',
      'med_../../secret',
    ]) {
      assert.equal(isDangerousMediaReference(bad), true, `Must flag dangerous ref: ${bad}`);
    }
    assert.equal(isDangerousMediaReference('med_0123456789abcdef01234567'), false);
  });

  it('enforces tunnel_private owner isolation, orderIndex, and restart persistence', async () => {
    const vault1 = new PrivateMediaVault(tmpDir);
    const rendered = await renderLocalGraphicImage({
      kind: 'infographic',
      title: 'PERSISTENCE TEST',
      format: 'png',
      width: 480,
      height: 300,
      metrics: [
        { label: 'VAULT', value: 'LOCKED', pct: 100 },
        { label: 'VPN', value: 'E2E', pct: 100 },
      ],
    });

    const privateRec = await vault1.storeImage({
      buffer: rendered.buffer,
      fileName: 'private-doc.png',
      caption: 'Tajny wykres sesji A',
      orderIndex: 2,
      createdBy: 'user',
      ownerTunnelId: 'tun-owner-a',
      ownerScope: 'tunnel_private',
      sourceKind: 'upload',
    });
    assert.match(privateRec.mediaId, MEDIA_ID_RE);
    assert.equal(privateRec.orderIndex, 2);

    // Owner A can read; Tunnel B is blocked with 403
    const ownerRead = vault1.readImageForSession(privateRec.mediaId, {
      tunnelId: 'tun-owner-a',
      channel: 'chan_gpt_oss',
    });
    assert.equal(Buffer.compare(ownerRead.buffer, rendered.buffer), 0);

    assert.throws(
      () =>
        vault1.readImageForSession(privateRec.mediaId, {
          tunnelId: 'tun-intruder-b',
          channel: 'chan_gpt_oss',
        }),
      (err: Error & { statusCode?: number; code?: string }) =>
        err.statusCode === 403 && err.code === 'MEDIA_OWNER_FORBIDDEN'
    );

    // Promote to channel_shared and verify restart persistence with fresh PrivateMediaVault instance
    vault1.promoteToChannelShared(privateRec.mediaId, 'tun-owner-a', 'msg-1');

    const vaultAfterRestart = new PrivateMediaVault(tmpDir);
    const restored = vaultAfterRestart.readImageForSession(privateRec.mediaId, {
      tunnelId: 'tun-new-session-after-restart',
      channel: 'chan_gpt_oss',
    });
    assert.equal(restored.record.mediaId, privateRec.mediaId);
    assert.equal(restored.record.caption, 'Tajny wykres sesji A');
    assert.equal(restored.record.orderIndex, 2);
    assert.equal(Buffer.compare(restored.buffer, rendered.buffer), 0);
  });
});

describe('REAL VISION + MEDIA BRIDGE — Model discovery & AI tools', () => {
  it('registers vision_analyze, render_image, and send_image in MITEK_ALL_TOOLS', () => {
    const names = new Set(MITEK_VISION_MEDIA_TOOLS.map((t) => t.name));
    assert.ok(names.has('vision_analyze'));
    assert.ok(names.has('render_image'));
    assert.ok(names.has('send_image'));
    for (const name of names) {
      assert.ok(MITEK_ALL_TOOLS.some((t) => t.name === name), `${name} must be in MITEK_ALL_TOOLS`);
    }
  });

  it('discovers conversational GPT-OSS 20B + vision_only model while keeping photorealistic unavailable', async () => {
    const bridge = new VisionMediaBridgeService();
    const mockFetch: typeof fetch = (async () =>
      new Response(
        JSON.stringify({
          object: 'list',
          data: [
            {
              id: 'openai/gpt-oss-20b',
              owned_by: 'ship-2809-cloudflare-bridge',
              role: 'conversational',
              capabilities: { chat: true, tools: true, vision: false, image_generation: false },
            },
            {
              id: '@cf/meta/llama-4-scout-17b-16e-instruct',
              owned_by: 'ship-2809-cloudflare-bridge',
              role: 'vision_only',
              capabilities: { chat: false, tools: false, vision: true, image_generation: false },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    const tel = await bridge.discoverModels(mockFetch, 'http://127.0.0.1:8100');
    assert.equal(tel.conversationalModelId, 'openai/gpt-oss-20b');
    assert.equal(tel.visionModelId, '@cf/meta/llama-4-scout-17b-16e-instruct');
    assert.equal(tel.visionAvailable, true);
    assert.equal(tel.photorealisticGenAvailable, false);
    assert.equal(tel.photorealisticModelId, null);
    assert.deepEqual(tel.localRendererFormats, ['image/png', 'image/jpeg', 'image/webp']);
  });

  it('executes render_image, refuses photorealistic fail-closed, and guards send_image against paths/URLs', async () => {
    const vault = new PrivateMediaVault(tmpDir);
    const engine = new BastillaMitekEngine(tmpDir);

    try {
      // 1. Local chart render -> attaches real PNG to chat
      const renderOut = await executeMitekTool(
        'render_image',
        {
          kind: 'bar_chart',
          title: 'TEST AI CHART',
          format: 'png',
          caption: 'Wykres wygenerowany lokalnie przez GPT-OSS 20B',
          labels: ['A', 'B', 'C'],
          values: [25, 60, 95],
        },
        {
          mitekEngine: engine,
          workspaceRoot: tmpDir,
          mediaVault: vault,
          tunnelId: 'tun-test-1',
        }
      );
      assert.equal(renderOut.trace.ok, true);
      assert.ok(renderOut.attachedMedia, 'render_image must return attachedMedia');
      assert.equal(renderOut.attachedMedia.mimeType, 'image/png');
      assert.match(renderOut.attachedMedia.mediaId ?? '', MEDIA_ID_RE);
      assert.equal(renderOut.attachedMedia.caption, 'Wykres wygenerowany lokalnie przez GPT-OSS 20B');

      // 2. Photorealistic request -> fail-closed honestly when no local text-to-image model exists
      const photoOut = await executeMitekTool(
        'render_image',
        {
          kind: 'photorealistic',
          title: 'Fotorealistyczny portret',
        },
        {
          mitekEngine: engine,
          workspaceRoot: tmpDir,
          mediaVault: vault,
          tunnelId: 'tun-test-1',
        }
      );
      assert.equal(photoOut.trace.ok, false);
      assert.equal(
        (photoOut.result as { code?: string }).code,
        'LOCAL_PHOTOREALISTIC_MODEL_UNAVAILABLE'
      );

      // 3. send_image with valid vault mediaId -> succeeds
      const sendOk = await executeMitekTool(
        'send_image',
        {
          mediaId: renderOut.attachedMedia.mediaId,
          caption: 'Ponownie wysłany wykres z podpisem',
        },
        {
          mitekEngine: engine,
          workspaceRoot: tmpDir,
          mediaVault: vault,
          tunnelId: 'tun-test-1',
        }
      );
      assert.equal(sendOk.trace.ok, true);
      assert.equal(sendOk.attachedMedia?.mediaId, renderOut.attachedMedia.mediaId);
      assert.equal(sendOk.attachedMedia?.caption, 'Ponownie wysłany wykres z podpisem');

      // 4. send_image with path traversal / secrets / external URL -> blocked!
      for (const badId of ['../.env', '/etc/passwd', 'https://evil.test/x.png', 'file:///etc/hosts']) {
        const blocked = await executeMitekTool(
          'send_image',
          { mediaId: badId, caption: 'attempt' },
          {
            mitekEngine: engine,
            workspaceRoot: tmpDir,
            mediaVault: vault,
            tunnelId: 'tun-test-1',
          }
        );
        assert.equal(blocked.trace.ok, false, `send_image must block ${badId}`);
        assert.equal(blocked.attachedMedia, undefined);
      }
    } finally {
      engine.close();
    }
  });
});
