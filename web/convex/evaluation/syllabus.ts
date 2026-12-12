/**
 * The UPSC Mains GS syllabus (web/syllabus.json, exported into promptAssets.ts):
 * paper → domain (40, e.g. "International_Relations") → topic (the official
 * syllabus lines, 172 in all). Used to tag every saved answer.
 */
import { UPSC_SYLLABUS_JSON } from "./promptAssets";

export type Paper = "GS1" | "GS2" | "GS3" | "GS4";
export const PAPERS: Paper[] = ["GS1", "GS2", "GS3", "GS4"];

type Raw = Record<Paper, { paper_name: string; domains: Record<string, { topics: string[] }> }>;
const RAW = JSON.parse(UPSC_SYLLABUS_JSON) as Raw;

export type SyllabusTopic = { id: string; label: string };
export type SyllabusDomain = { id: string; label: string; paper: Paper; topics: SyllabusTopic[] };

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);

/** "International_Relations" → "International Relations". */
export const domainLabel = (id: string) => id.replace(/_/g, " ");

export const SYLLABUS: SyllabusDomain[] = PAPERS.flatMap((paper) =>
  Object.entries(RAW[paper]?.domains ?? {}).map(([id, d]) => ({
    id,
    label: domainLabel(id),
    paper,
    // Topic id = domain + slug of the syllabus line, so it survives reordering the file.
    topics: d.topics.map((t) => ({ id: `${id}.${slug(t)}`, label: t.trim() })),
  })),
);

export function domainsFor(paper: Paper): SyllabusDomain[] {
  return SYLLABUS.filter((d) => d.paper === paper);
}

/** Find a domain by its key, forgiving spaces/hyphens and case ("international relations"). */
export function findDomain(raw: string | undefined, paper?: Paper): SyllabusDomain | undefined {
  if (!raw) return undefined;
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  const key = norm(raw);
  return SYLLABUS.find((d) => norm(d.id) === key && (!paper || d.paper === paper));
}
