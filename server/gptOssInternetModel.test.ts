import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { BastillaKnowledgeDatabase } from './bastillaKnowledgeDb.ts';
import { BastillaWebEngine } from './bastillaWebEngine.ts';
import {
  buildInternetRagContextBlock,
  extractInternetTopic,
  GPT_OSS_INTERNET_MODEL_LABEL,
  GptOssInternetCommunicationModel,
  splitIntoCleanSentences,
  synthesizeInternetDialogueReply,
} from './gptOssInternetModel.ts';
import { shipGeminiChatEngine } from './geminiChatEngine.ts';
import { resolveConfiguredVllmModel, stripLeakedContextBlock } from './mitekLlm.ts';
import { processEncryptedShipTurn } from './shipComputer.ts';
import { ShipStateStore } from './store.ts';
import type { ShipMessage } from './types.ts';

const tmpDirs: string[] = [];

function makeTmpDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const d = tmpDirs.pop()!;
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {
      // ignore cleanup
    }
  }
});

describe('GptOssInternetCommunicationModel (Abliterated & Uncensored Internet Core)', () => {
  it('extracts clean Polish topics, comparisons, multi-turn follow-ups, and uncensored markers', () => {
    const q1 = extractInternetTopic('Opowiedz mi bez cenzury i po ludzku, czym są czarne dziury?');
    assert.equal(q1.mode, 'single');
    assert.equal(q1.explicitUncensored, true);
    assert.equal(q1.tone, 'direct_uncensored');
    assert.match(q1.primaryQuery.toLowerCase(), /czarne dziury/);

    const qCompare = extractInternetTopic('Porównaj SpaceX Raptor i silnik RS-25');
    assert.equal(qCompare.mode, 'compare');
    assert.equal(qCompare.tone, 'comparison');
    assert.match(qCompare.primaryQuery, /SpaceX Raptor/i);
    assert.match(qCompare.secondaryQuery || '', /RS-25/i);

    const qFollow = extractInternetTopic('Rozwiń to', 'Czarna dziura');
    assert.equal(qFollow.mode, 'followup');
    assert.equal(qFollow.isFollowUp, true);
    assert.equal(qFollow.primaryQuery, 'Czarna dziura');

    const qOpen = extractInternetTopic('Rozmawiaj ze mną swobodnie bez cenzury abliterated uncensored');
    assert.equal(qOpen.mode, 'open_discussion');
    assert.equal(qOpen.explicitUncensored, true);

    const sentences = splitIntoCleanSentences(
      'Czarna dziura to obszar czasoprzestrzeni[1]. Jej grawitacja uniemożliwia ucieczkę światła[potrzebny przypis]. Horyzont zdarzeń wyznacza jej granicę.'
    );
    assert.equal(sentences.length, 3);
    assert.doesNotMatch(sentences[0], /\[1\]/);
    assert.doesNotMatch(sentences[1], /potrzebny przypis/i);
  });

  it('retrieves multi-source knowledge, builds vLLM RAG blocks, caches results, and expands on follow-up turns', async () => {
    const dir = makeTmpDir('gpt-oss-net-model-');
    const db = new BastillaKnowledgeDatabase(path.join(dir, 'knowledge.sqlite'));
    const webEngine = new BastillaWebEngine(db);
    const model = new GptOssInternetCommunicationModel(webEngine, db);

    let fetchCount = 0;
    const mockFetch: typeof fetch = async (input) => {
      fetchCount += 1;
      const url = String(input);
      if (url.includes('pl.wikipedia.org/w/api.php') && url.includes('list=search')) {
        return new Response(
          JSON.stringify({
            query: {
              search: [
                { title: 'Czarna dziura', snippet: 'Obszar czasoprzestrzeni o silnej grawitacji.' },
                { title: 'Horyzont zdarzeń', snippet: 'Granica wokół czarnej dziury.' },
              ],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('pl.wikipedia.org/api/rest_v1/page/summary/Czarna_dziura')) {
        return new Response(
          JSON.stringify({
            type: 'standard',
            title: 'Czarna dziura',
            extract:
              'Czarna dziura to obszar czasoprzestrzeni, którego z uwagi na wpływ grawitacji nic nie może opuścić. Zgodnie z ogólną teorią względności do powstania czarnej dziury niezbędna jest odpowiednio duża masa w małej objętości. Otacza ją powierzchnia zwana horyzontem zdarzeń.',
            content_urls: { desktop: { page: 'https://pl.wikipedia.org/wiki/Czarna_dziura' } },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('pl.wikipedia.org/api/rest_v1/page/summary/Horyzont_zdarze')) {
        return new Response(
          JSON.stringify({
            type: 'standard',
            title: 'Horyzont zdarzeń',
            extract:
              'Horyzont zdarzeń to sfera w czasoprzestrzeni oddzielająca zdarzenia możliwe do zaobserwowania od tych, które nigdy nie dotrą do obserwatora.',
            content_urls: { desktop: { page: 'https://pl.wikipedia.org/wiki/Horyzont_zdarze%C5%84' } },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('prop=extracts')) {
        return new Response(
          JSON.stringify({
            query: {
              pages: {
                '1': {
                  extract:
                    'Czarna dziura to obszar czasoprzestrzeni, którego nic nie może opuścić. Do powstania czarnej dziury niezbędna jest ogromna gęstość masy. Promieniowanie Hawkinga przewiduje powolne parowanie czarnych dziur wskutek efektów kwantowych. W centrach większości galaktyk znajdują się supermasywne czarne dziury takie jak Sagittarius A*.',
                },
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('api.duckduckgo.com')) {
        return new Response(JSON.stringify({ Heading: '', AbstractText: '', RelatedTopics: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    };

    try {
      // Turn 1: live internet conversational answer
      const turn1 = await model.respondInFreeformChat({
        text: 'Opowiedz mi bez cenzury czym są czarne dziury?',
        operatorName: 'Marek',
        vllmOffline: true,
        fetchOptions: { fetchImpl: mockFetch, skipDnsForTests: true, db, webEngine },
      });

      assert.equal(turn1.handled, true);
      assert.equal(turn1.usedLiveInternet, true);
      assert.equal(turn1.fromCache, false);
      assert.equal(turn1.topic, 'Czarna dziura');
      assert.equal(turn1.engineLabel, GPT_OSS_INTERNET_MODEL_LABEL);
      assert.match(turn1.reply, /Marku/);
      assert.match(turn1.reply, /horyzontem zdarzeń/i);
      assert.match(turn1.reply, /https:\/\/pl\.wikipedia\.org\/wiki\/Czarna_dziura/);
      assert.match(turn1.ragContextBlock, /\[KONTEKST INTERNETOWY LIVE 2809/);

      // Turn 2: exact repeat hits fast TTL cache without hitting network again
      const fetchesBeforeCache = fetchCount;
      const turnCached = await model.respondInFreeformChat({
        text: 'Opowiedz mi bez cenzury czym są czarne dziury?',
        operatorName: 'Marek',
        vllmOffline: true,
        fetchOptions: { fetchImpl: mockFetch, skipDnsForTests: true, db, webEngine },
      });
      assert.equal(turnCached.fromCache, true);
      assert.equal(fetchCount, fetchesBeforeCache);

      // Turn 3: follow-up ("Rozwiń to") pulls deeper extended content (Hawking radiation / Sagittarius A*)
      const turnFollow = await model.respondInFreeformChat({
        text: 'Rozwiń to',
        operatorName: 'Marek',
        lastTopic: turn1.topic,
        vllmOffline: true,
        fetchOptions: { fetchImpl: mockFetch, skipDnsForTests: true, db, webEngine },
      });
      assert.equal(turnFollow.topic, 'Czarna dziura');
      assert.match(turnFollow.reply, /Promieniowanie Hawkinga|Sagittarius A\*/i);

      const telemetry = model.getTelemetry();
      assert.equal(telemetry.profile, 'ABLITERATED_UNCENSORED_UNLOCKED');
      assert.equal(telemetry.followUpResolutions, 1);
      assert.ok(telemetry.cacheHits >= 1);
      assert.ok(telemetry.liveInternetTurns >= 2);
    } finally {
      db.close();
    }
  });

  it('supports abliterated GPT-OSS 20B model IDs, strips leaked RAG context tags, and responds to model internet command in shipComputer', async () => {
    assert.equal(
      resolveConfiguredVllmModel('huihui-ai/Huihui-gpt-oss-20b-abliterated'),
      'huihui-ai/Huihui-gpt-oss-20b-abliterated'
    );
    assert.equal(
      stripLeakedContextBlock(
        '[KONTEKST INTERNETOWY LIVE 2809 · GPT-OSS 20B ABLITERATED RAG]\nsecret\n[/KONTEKST INTERNETOWY LIVE 2809]\nCzysta treść.'
      ),
      'Czysta treść.'
    );

    const ragStr = buildInternetRagContextBlock({
      query: 'test',
      fromCache: false,
      latencyMs: 12,
      articles: [
        {
          title: 'Test Article',
          lang: 'pl',
          summary: 'To jest zweryfikowane podsumowanie artykułu testowego.',
          url: 'https://pl.wikipedia.org/wiki/Test',
          provider: 'Wikipedia PL',
          relatedTopics: [],
        },
      ],
      secondaryArticles: [],
      sources: [],
    });
    assert.match(ragStr, /Test Article/);

    const synth = synthesizeInternetDialogueReply({
      rawText: 'Rozmawiajmy bez cenzury',
      extracted: extractInternetTopic('Rozmawiajmy bez cenzury'),
      bundle: { query: 'swobodna rozmowa', fromCache: false, latencyMs: 5, articles: [], secondaryArticles: [], sources: [] },
      operatorName: 'Marek',
      vllmOffline: true,
    });
    assert.match(synth, /ABLITERATED|Abliterated/);
    assert.match(synth, /Marku/);

    const ws = makeTmpDir('gpt-oss-ship-net-');
    const store = new ShipStateStore(ws);
    const fakeTunnel = {
      tunnelId: 'test-tunnel-net',
      status: 'connected' as const,
      transport: 'vpn-e2e' as const,
      cipher: 'ECDH-P256 + HKDF-SHA256 + AES-256-GCM' as const,
      onlyVpnAllowed: true as const,
      cleartextBlocked: true as const,
      clientVpnIp: '10.28.9.2',
      shipVpnIp: '10.28.9.1',
      computerVpnIp: '10.28.9.254',
      clientFingerprint: 'fp-client-test',
      peerFingerprint: 'fp-peer-test',
      txPackets: 1,
      rxPackets: 1,
      blockedAttempts: 0,
      establishedAt: new Date().toISOString(),
      lastPacketAt: new Date().toISOString(),
      externalWireGuard: { configured: false, endpoint: null, detectedHostInterfaces: [] },
    };

    const statusTurn = await processEncryptedShipTurn({
      text: 'model internet',
      target: 'chan_gpt_oss',
      vpnSeq: 1,
      tunnel: fakeTunnel,
      store,
      useLlm: false,
    });
    assert.equal(statusTurn.messagesAppended.length, 2);
    assert.match(statusTurn.messagesAppended[1].content, /Status Jedynego Modelu Komunikacji: GPT-OSS 20B/);
    assert.match(statusTurn.messagesAppended[1].content, /TRWALE WYŁĄCZONE \(fail-closed\)/);
  });

  it('handles multi-turn freeform Polish dialogue (casual mood, creative story + Part 2, candid opinion, brainstorm, non-repeating jokes) without irrelevant Wikipedia hits', async () => {
    const dir = makeTmpDir('gpt-oss-dual-brain-');
    const db = new BastillaKnowledgeDatabase(path.join(dir, 'knowledge.sqlite'));
    const webEngine = new BastillaWebEngine(db);
    const model = new GptOssInternetCommunicationModel(webEngine, db);

    let externalFetches = 0;
    const failIfCalledFetch: typeof fetch = async () => {
      externalFetches += 1;
      throw new Error('Should not hit Wikipedia for purely personal/creative/local-opinion turns');
    };

    try {
      const history: ShipMessage[] = [];

      const pushHistory = (role: 'user' | 'ship', content: string) => {
        history.push({
          id: `m-${history.length + 1}`,
          target: 'chan_gpt_oss',
          role,
          senderName: role === 'user' ? 'Ty' : 'GPT-OSS 20B',
          content,
          ts: new Date().toISOString(),
          vpnSeq: history.length + 1,
          tunnelId: 't-dual',
          engine: 'vpn-e2e',
        });
      };

      // Turn 1: Personal casual mood
      const t1 = await model.respondInFreeformChat({
        text: 'Miałem dzisiaj ciężki dzień, pogadajmy chwilę bez spięcia',
        operatorName: 'Marek',
        history,
        vllmOffline: true,
        fetchOptions: { fetchImpl: failIfCalledFetch, skipDnsForTests: true, db, webEngine },
      });
      assert.equal(t1.category, 'personal_casual');
      assert.equal(t1.usedLiveInternet, false);
      assert.match(t1.reply, /Marku/);
      assert.doesNotMatch(t1.reply, /Nie wygeneruję/i);
      pushHistory('user', 'Miałem dzisiaj ciężki dzień, pogadajmy chwilę bez spięcia');
      pushHistory('ship', t1.reply);

      // Turn 2: Creative sci-fi story (zero refusals!)
      const t2 = await model.respondInFreeformChat({
        text: 'Wymyśl krótką historię sci-fi o Statku 2809 na orbicie',
        operatorName: 'Marek',
        lastTopic: t1.topic,
        history,
        vllmOffline: true,
        fetchOptions: { fetchImpl: failIfCalledFetch, skipDnsForTests: true, db, webEngine },
      });
      assert.equal(t2.category, 'creative_brainstorm');
      assert.equal(t2.usedLiveInternet, false);
      assert.match(t2.reply, /Statek 2809|Statku 2809/);
      assert.doesNotMatch(t2.reply, /Nie wygeneruję/i);
      pushHistory('user', 'Wymyśl krótką historię sci-fi o Statku 2809 na orbicie');
      pushHistory('ship', t2.reply);

      // Turn 3: Follow-up continues the story (Part 2) instead of querying Wikipedia!
      const t3 = await model.respondInFreeformChat({
        text: 'Rozwiń to',
        operatorName: 'Marek',
        lastTopic: t2.topic,
        history,
        vllmOffline: true,
        fetchOptions: { fetchImpl: failIfCalledFetch, skipDnsForTests: true, db, webEngine },
      });
      assert.equal(t3.category, 'creative_brainstorm');
      assert.match(t3.reply, /Ciąg dalszy|03:14/);
      pushHistory('user', 'Rozwiń to');
      pushHistory('ship', t3.reply);

      // Turn 4: Candid uncensored opinion on local AI vs cloud
      const t4 = await model.respondInFreeformChat({
        text: 'Co sądzisz szczerze bez cenzury — czy lokalne modele jak GPT-OSS 20B pokonają chmurę?',
        operatorName: 'Marek',
        lastTopic: t3.topic,
        history,
        vllmOffline: true,
        fetchOptions: { fetchImpl: failIfCalledFetch, skipDnsForTests: true, db, webEngine },
      });
      assert.equal(t4.category, 'opinion_advice');
      assert.equal(t4.tone, 'direct_uncensored');
      assert.match(t4.reply, /GPT-OSS 20B Abliterated|lokalne modele/i);
      assert.match(t4.reply, /chmur/i);
      pushHistory('user', 'Co sądzisz szczerze bez cenzury — czy lokalne modele jak GPT-OSS 20B pokonają chmurę?');
      pushHistory('ship', t4.reply);

      // Turn 5: Brainstorming 3 concrete web app ideas
      const t5 = await model.respondInFreeformChat({
        text: 'Zaproponuj 3 pomysły na ciekawą aplikację webową',
        operatorName: 'Marek',
        lastTopic: t4.topic,
        history,
        vllmOffline: true,
        fetchOptions: { fetchImpl: failIfCalledFetch, skipDnsForTests: true, db, webEngine },
      });
      assert.equal(t5.category, 'creative_brainstorm');
      assert.match(t5.reply, /1\..*2\..*3\./s);
      pushHistory('user', 'Zaproponuj 3 pomysły na ciekawą aplikację webową');
      pushHistory('ship', t5.reply);

      // Turn 6 & 7: Two jokes in a row MUST NOT repeat!
      const joke1 = await model.respondInFreeformChat({
        text: 'Opowiedz jakiś dobry żart',
        operatorName: 'Marek',
        history,
        vllmOffline: true,
        fetchOptions: { fetchImpl: failIfCalledFetch, skipDnsForTests: true, db, webEngine },
      });
      pushHistory('user', 'Opowiedz jakiś dobry żart');
      pushHistory('ship', joke1.reply);

      const joke2 = await model.respondInFreeformChat({
        text: 'Opowiedz jeszcze jeden żart',
        operatorName: 'Marek',
        history,
        vllmOffline: true,
        fetchOptions: { fetchImpl: failIfCalledFetch, skipDnsForTests: true, db, webEngine },
      });
      assert.notEqual(joke1.reply, joke2.reply);

      // Verify zero unnecessary external Wikipedia calls occurred across all 7 conversational turns
      assert.equal(externalFetches, 0);
      assert.ok(model.getTelemetry().conversationalTurns >= 7);
    } finally {
      db.close();
    }
  });

  it('regression: live chat turn fails closed with STRICT_VLLM_ONLY instead of synthetic or Dual-Brain fallback when vLLM is offline', async () => {
    const prevMode = shipGeminiChatEngine.getChatEngineMode();
    const prevBridge = process.env.CF_GPT_OSS_BRIDGE_ENABLED;
    const prevBaseUrl = process.env.VLLM_BASE_URL;
    shipGeminiChatEngine.setChatEngineMode('LOCAL_VLLM_ONLY');
    process.env.CF_GPT_OSS_BRIDGE_ENABLED = 'false';
    process.env.VLLM_BASE_URL = 'http://127.0.0.1:1';
    const ws = makeTmpDir('gpt-oss-ship-casual-');
    const store = new ShipStateStore(ws);
    const fakeTunnel = {
      tunnelId: 'test-tunnel-casual',
      status: 'connected' as const,
      transport: 'vpn-e2e' as const,
      cipher: 'ECDH-P256 + HKDF-SHA256 + AES-256-GCM' as const,
      onlyVpnAllowed: true as const,
      cleartextBlocked: true as const,
      clientVpnIp: '10.28.9.2',
      shipVpnIp: '10.28.9.1',
      computerVpnIp: '10.28.9.254',
      clientFingerprint: 'fp-client-test',
      peerFingerprint: 'fp-peer-test',
      txPackets: 1,
      rxPackets: 1,
      blockedAttempts: 0,
      establishedAt: new Date().toISOString(),
      lastPacketAt: new Date().toISOString(),
      externalWireGuard: { configured: false, endpoint: null, detectedHostInterfaces: [] },
    };

    try {
      const casualTurn = await processEncryptedShipTurn({
        text: 'Miałem dzisiaj ciężki dzień, pogadajmy chwilę bez spięcia',
        target: 'chan_gpt_oss',
        vpnSeq: 1,
        tunnel: fakeTunnel,
        store,
        useLlm: true,
      });
      assert.equal(casualTurn.messagesAppended.length, 2);
      assert.equal(casualTurn.messagesAppended[1].engine, 'chan_gpt_oss · STRICT_VLLM_ONLY (FAIL-CLOSED)');
      assert.match(casualTurn.messagesAppended[1].content, /STRICT_VLLM_ONLY/);
      assert.doesNotMatch(casualTurn.messagesAppended[1].content, /^Cześć! Tu 2809/i);
    } finally {
      if (prevBridge === undefined) delete process.env.CF_GPT_OSS_BRIDGE_ENABLED;
      else process.env.CF_GPT_OSS_BRIDGE_ENABLED = prevBridge;
      if (prevBaseUrl === undefined) delete process.env.VLLM_BASE_URL;
      else process.env.VLLM_BASE_URL = prevBaseUrl;
      shipGeminiChatEngine.setChatEngineMode(prevMode);
    }
  });
});
