// Papers linked to the open one, from OpenAlex (free, CC0), called from the browser with only the DOI or an OpenAlex id.
// Without a key OpenAlex allows $0.10 of use a day per user: a DOI lookup is free, each list below costs $0.0001.
import { splitName, type Meta } from './cite.ts';

export type Paper = { id: string; title: string; year?: number; authors: string[]; venue?: string; cited: number; doi?: string; pdf?: string; url: string };
export type Kind = 'refs' | 'citing' | 'similar';
export const KIND_LABEL: Record<Kind, string> = { refs: '참고문헌', citing: '이 논문을 인용한 논문', similar: '비슷한 논문' };

export type OaWork = {
  id: string; doi?: string | null; display_name?: string | null; publication_year?: number | null;
  authorships?: { author: { display_name?: string | null } }[]; cited_by_count?: number; referenced_works_count?: number;
  open_access?: { oa_url?: string | null }; primary_location?: { source?: { display_name?: string | null } | null; landing_page_url?: string | null } | null;
};

const API = 'https://api.openalex.org';
const SELECT = 'id,doi,display_name,publication_year,authorships,cited_by_count,referenced_works_count,open_access,primary_location';

export function toPaper(w: OaWork): Paper {
  const doi = w.doi?.replace(/^https?:\/\/doi\.org\//i, '') || undefined;
  return {
    id: w.id.split('/').pop()!, title: w.display_name || '(제목 없음)', year: w.publication_year ?? undefined,
    authors: (w.authorships ?? []).map((a) => a.author.display_name ?? '').filter(Boolean), venue: w.primary_location?.source?.display_name ?? undefined,
    cited: w.cited_by_count ?? 0, doi, pdf: w.open_access?.oa_url ?? undefined, url: w.doi || w.primary_location?.landing_page_url || w.id,
  };
}

/** For a RIS/BibTeX file of a list (Zotero import). */
export const paperMeta = (p: Paper): Meta => ({
  type: 'article', authors: p.authors.map(splitName), title: p.title, year: p.year ? String(p.year) : undefined, container: p.venue, doi: p.doi,
});

/** The filter that lists each kind for work `id` (W…): what it cites, what cites it, what OpenAlex finds related. */
export const listUrl = (kind: Kind, id: string) =>
  `${API}/works?filter=${{ refs: 'cited_by', citing: 'cites', similar: 'related_to' }[kind]}:${id}&select=${SELECT}&per-page=50${kind === 'similar' ? '' : '&sort=cited_by_count:desc'}`;

async function get(url: string) {
  const res = await fetch(url).catch(() => null);
  if (!res) throw new Error('OpenAlex에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요.');
  if (res.status === 404) throw new Error('OpenAlex에 없는 DOI입니다(책이나 아주 새 논문은 없을 수 있음).');
  if (res.status === 429) throw new Error('OpenAlex 오늘 무료 사용량을 다 썼습니다. 내일 다시 해 주세요.');
  if (!res.ok) throw new Error(`OpenAlex 오류 (${res.status})`);
  return res.json();
}

export async function findWork(doi: string): Promise<Paper & { refs: number }> {
  const w: OaWork = await get(`${API}/works/doi:${doi.split('/').map(encodeURIComponent).join('/')}?select=${SELECT}`);
  return { ...toPaper(w), refs: w.referenced_works_count ?? 0 };
}

export const listWorks = async (kind: Kind, id: string): Promise<Paper[]> => ((await get(listUrl(kind, id))).results as OaWork[]).map(toPaper);
