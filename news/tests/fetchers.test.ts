import { describe, expect, it } from 'vitest';
import { decodeBody, parseFeed, parseGdelt, parseHackerNews } from '../src/collect/fetchers.js';
import { canonicalUrl } from '../src/normalize.js';
import { collect } from '../src/service.js';
import { source, tmpLaunch } from './helpers.js';

describe('parsers', () => {
  it('RSS 2.0, Atom and RDF', () => {
    expect(parseFeed('<rss><channel><item><title>T &amp; U</title><link>https://a.fr/1</link><pubDate>Sun, 01 Nov 2026 08:00:00 GMT</pubDate></item></channel></rss>'))
      .toEqual([{ url: 'https://a.fr/1', title: 'T & U', publishedAt: 'Sun, 01 Nov 2026 08:00:00 GMT' }]);
    expect(parseFeed('<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>A</title><link rel="alternate" href="https://b.fr/2"/><updated>2026-11-01T08:00:00Z</updated></entry></feed>'))
      .toEqual([{ url: 'https://b.fr/2', title: 'A', publishedAt: '2026-11-01T08:00:00Z' }]);
    expect(parseFeed('<rdf:RDF><item><title>R</title><link>https://c.fr/3</link><dc:date>2026-11-01</dc:date></item></rdf:RDF>')[0]?.url).toBe('https://c.fr/3');
  });
  it('GDELT and Hacker News', () => {
    expect(parseGdelt(JSON.stringify({ articles: [{ url: 'https://d.de/x', title: 'EZB', seendate: '20261101T080000Z', domain: 'd.de', language: 'German', sourcecountry: 'Germany' }] })))
      .toEqual([{ url: 'https://d.de/x', title: 'EZB', outlet: 'd.de', publishedAt: '2026-11-01T08:00:00Z', language: 'de', country: 'Germany' }]);
    expect(parseGdelt('{}')).toEqual([]);
    expect(parseHackerNews(JSON.stringify({ hits: [{ objectID: '1', url: 'https://www.e.com/p', title: 'Show HN', created_at: '2026-11-01T08:00:00Z' }, { objectID: '2', title: 'Ask HN' }] })))
      .toEqual([{ url: 'https://www.e.com/p', title: 'Show HN', outlet: 'e.com', publishedAt: '2026-11-01T08:00:00Z' }]);
  });
  it('an answer that is no feed is an error of the source, never "no news"', () => {
    expect(() => parseFeed('<!DOCTYPE html><html><body>Log in</body></html>')).toThrow(/not an RSS nor an Atom feed: <!DOCTYPE html>/);
    expect(() => parseFeed('')).toThrow(/not an RSS/);
    expect(parseFeed('<rss><channel><title>Empty today</title></channel></rss>')).toEqual([]);
    expect(() => parseGdelt('Your query was too short or too long.')).toThrow('GDELT: Your query was too short or too long.');
  });
  it('a refusal of GDELT is an error of its source, and is not kept as its answer', async () => {
    const launch = tmpLaunch({}, [source({ id: 'gd', type: 'gdelt', query: 'x' })]);
    let asked = 0;
    const fetcher = async () => { asked++; return new Response('Your query was too short or too long.', { status: 200 }); };
    for (const now of ['2026-11-01T08:00:00Z', '2026-11-01T08:01:00Z']) {
      const { sources } = await collect(launch, { force: true, fetcher, now: new Date(now) });
      expect(sources).toMatchObject({ fetched: 0, errors: [{ id: 'gd', error: 'GDELT: Your query was too short or too long.' }] });
    }
    expect(asked).toBe(2);
  });
  it('decodes ISO-8859-1 feeds', () => {
    const latin = new Uint8Array([...new TextEncoder().encode('<?xml version="1.0" encoding="ISO-8859-1"?><t>'), 0xe9, ...new TextEncoder().encode('</t>')]);
    expect(decodeBody(latin.buffer, 'text/xml')).toContain('<t>é</t>');
    expect(decodeBody(new TextEncoder().encode('é').buffer as ArrayBuffer, 'text/xml; charset=UTF-8')).toBe('é');
  });
  it('canonical URLs drop tracking and fragments', () => {
    expect(canonicalUrl('http://www.Le-Monde.fr/a/?utm_source=rss&id=3#top')).toBe('https://le-monde.fr/a?id=3');
  });
});
