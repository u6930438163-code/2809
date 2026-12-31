import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertPublicHostnameResolvesCleanly,
  executePublicPing,
  extractHtmlSummary,
  fetchPublicWebPage,
  isPublicIPAddress,
  isPublicIPv4,
  parsePingRequest,
  parseWebRead,
  publicWebUrl,
  searchPublicInternet,
} from './networkDiagnostics';

test('single explicit public ping, rejects private, special ranges and shell syntax', () => {
  assert.deepEqual(parsePingRequest('ping -c 1 -W 2 1.1.1.1'), { target: '1.1.1.1' });
  assert.deepEqual(parsePingRequest('Puść ping na 8.8.8.8'), { target: '8.8.8.8' });
  assert.deepEqual(
    parsePingRequest('Diagnostyka: wykonaj rzeczywiste polecenie ping -c 1 -W 2 1.1.1.1 przez dostępne narzędzie diagnostyczne.'),
    { target: '1.1.1.1' }
  );
  assert.deepEqual(
    parsePingRequest('[Konektor 2809 / ChatGPT] Diagnostyka: wykonaj polecenie ping 8.8.8.8'),
    { target: '8.8.8.8' }
  );
  for (const ip of [
    '127.0.0.1',
    '10.0.0.1',
    '169.254.169.254',
    '172.16.0.1',
    '192.168.1.1',
    '100.64.1.1',
    '203.0.113.1',
    '224.1.1.1',
    '0.0.0.0',
    '192.0.2.1',
    '198.51.100.1',
    '198.18.0.0',
    '255.255.255.255',
  ]) {
    assert.equal(isPublicIPv4(ip), false, ip);
  }
  for (const msg of ['ping 1.1.1.1; whoami', 'ping 1.1.1.1/24', 'ping 1.1.1.1 8.8.8.8', 'ping 127.0.0.1', 'ping localhost']) {
    assert.deepEqual(parsePingRequest(msg), { target: null });
  }
  assert.equal(parsePingRequest('Czym jest ping 1.1.1.1?'), null);
});

test('ICMP process arguments are fixed and success, actual exit and missing binary are distinct', async () => {
  const ok = await executePublicPing('1.1.1.1', async (bin, args) => {
    assert.equal(bin, 'ping');
    assert.deepEqual(args, ['-n', '-4', '-c', '1', '-W', '2', '1.1.1.1']);
    return { stdout: 'actual fixture ping output', stderr: '' };
  });
  assert.equal(ok.detail.exitCode, 0);
  assert.match(ok.content, /actual fixture ping output/);
  const error = await executePublicPing('1.1.1.1', async () => {
    throw { code: 2, stderr: 'Operation not permitted' };
  });
  assert.equal(error.detail.exitCode, 2);
  assert.match(error.content, /Operation not permitted/);
  const missing = await executePublicPing('1.1.1.1', async () => {
    throw { code: 'ENOENT' };
  });
  assert.equal(missing.detail.exitCode, 127);
  assert.match(missing.content, /Nie wykonano pomiaru/);
  const blocked = await executePublicPing('127.0.0.1', async () => {
    throw Error('must never run');
  });
  assert.equal(blocked.detail.exitCode, 126);
});

test('web URL policy, prefixed search parsing, and SSRF DNS guards', async () => {
  assert.equal(publicWebUrl('https://www.debian.org/releases/trixie/'), 'https://www.debian.org/releases/trixie/');
  for (const url of [
    'http://example.org',
    'https://127.0.0.1/',
    'https://x.internal/',
    'https://user:pass@example.org/',
    'https://example.org/?token=hidden',
    'https://test.trycloudflare.com/',
  ]) {
    assert.equal(publicWebUrl(url), null, url);
  }

  assert.deepEqual(parseWebRead('Odczytaj https://www.debian.org/releases/trixie/'), {
    urls: ['https://www.debian.org/releases/trixie/'],
    kind: 'page',
  });
  assert.deepEqual(parseWebRead('Diagnostyka: pobierz https://www.debian.org/releases/trixie/'), {
    urls: ['https://www.debian.org/releases/trixie/'],
    kind: 'page',
  });

  const search = parseWebRead('Wyszukaj w internecie Debian 13 Trixie');
  assert.equal(search?.kind, 'encyclopedia');
  assert.equal(new URL(search!.urls[0]).searchParams.get('srsearch'), 'Debian 13 Trixie');

  const prefixedSearch = parseWebRead(
    'Test diagnostyczny od Mateusza: wyszukaj w internecie oficjalną stronę Debian 13 Trixie i podaj aktualną treść oraz URL źródła. Użyj rzeczywistego narzędzia wyszukiwania, nie pamięci modelu.'
  );
  assert.equal(prefixedSearch?.kind, 'encyclopedia');
  assert.equal(prefixedSearch?.query, 'Debian 13 Trixie');
  assert.equal(new URL(prefixedSearch!.urls[0]).searchParams.get('srsearch'), 'Debian 13 Trixie');

  assert.deepEqual(parseWebRead('Wyszukaj w internecie mój token 123')?.urls, []);

  // IPv6 & DNS rebinding protection
  assert.equal(isPublicIPAddress('::1'), false);
  assert.equal(isPublicIPAddress('fe80::1'), false);
  assert.equal(isPublicIPAddress('fd12:3456:789a::1'), false);
  assert.equal(isPublicIPAddress('::ffff:127.0.0.1'), false);
  assert.equal(isPublicIPAddress('93.184.216.34'), true);

  await assert.rejects(
    () =>
      assertPublicHostnameResolvesCleanly('evil-rebind.example', async () => [
        { address: '169.254.169.254', family: 4 },
      ]),
    /SSRF_PRIVATE_IP_BLOCKED/
  );
});

test('fetchPublicWebPage and searchPublicInternet parse HTML cleanly and block private redirects', async () => {
  const html = `
    <html>
      <head><title>Debian -- Debian &quot;trixie&quot; Release Information</title></head>
      <body>
        <script>window.secret=1;</script>
        <h1>Debian 13 Trixie</h1>
        <p>Debian 13 (trixie) is the stable release.</p>
        <a href="/releases/trixie/">Debian trixie info</a>
      </body>
    </html>
  `;
  const summary = extractHtmlSummary(html, 'https://www.debian.org/');
  assert.equal(summary.title, 'Debian -- Debian "trixie" Release Information');
  assert.match(summary.excerpt, /Debian 13 \(trixie\)/);
  assert.doesNotMatch(summary.excerpt, /window\.secret/);
  assert.equal(summary.links[0]?.href, 'https://www.debian.org/releases/trixie/');

  const publicDns = async () => [{ address: '151.101.2.132', family: 4 }];
  const blockedRedirect = await fetchPublicWebPage('https://www.debian.org/', {
    dnsLookup: publicDns,
    fetchFn: (async () =>
      new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/admin' } })) as typeof fetch,
  });
  assert.equal(blockedRedirect.ok, false);
  assert.equal(blockedRedirect.error, 'REDIRECT_BLOCKED_BY_SSRF_POLICY');

  const searchRes = await searchPublicInternet('Debian 13 Trixie', {
    dnsLookup: publicDns,
    fetchFn: (async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u.includes('list=search')) {
        return Response.json({
          query: { search: [{ title: 'Debian', snippet: 'Debian Linux OS' }] },
        });
      }
      if (u.includes('prop=info')) {
        return Response.json({
          query: {
            pages: {
              '1': {
                title: 'Debian',
                fullurl: 'https://en.wikipedia.org/wiki/Debian',
                extract: 'Debian is a Linux distribution.',
                extlinks: [{ '*': 'https://www.debian.org/' }],
              },
            },
          },
        });
      }
      if (u.includes('api.duckduckgo.com')) {
        return Response.json({ Heading: 'Debian', AbstractURL: 'https://www.debian.org/' });
      }
      return new Response(html, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
    }) as typeof fetch,
  });

  assert.equal(searchRes.ok, true);
  assert.ok(searchRes.fetchedPages.length >= 1);
  assert.equal(searchRes.fetchedPages[0]?.finalUrl, 'https://www.debian.org/releases/trixie/');
});
