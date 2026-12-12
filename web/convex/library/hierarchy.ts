/**
 * One hierarchy for the current affairs library:
 *
 *   GS paper → syllabus domain (web/syllabus.json) → syllabus topic
 *            → current affairs subtopic (evaluation/currentAffairsTaxonomy.ts) → angle
 *
 * Each of the 68 subtopics belongs to exactly one syllabus domain (fixed here,
 * by hand), so the two lists can never disagree on a card. The tagger picks
 * the subtopic and a topic number inside that subtopic's domain; the paper
 * and domain follow from the subtopic.
 */
import { allSubtopics, type Angle } from "../evaluation/currentAffairsTaxonomy";
import { type Paper, type SyllabusDomain, SYLLABUS } from "../evaluation/syllabus";

export const SUBTOPIC_DOMAIN: Record<string, string> = {
  // GS1
  "art_culture.heritage": "Indian_Heritage_and_Culture",
  "history.ancient_medieval": "Indian_Heritage_and_Culture",
  "history.modern": "Modern_Indian_History",
  "history.post_independence": "Post_Independence_India",
  "history.world": "World_History",
  "society.women": "Indian_Society",
  "society.population": "Indian_Society",
  "society.urbanisation": "Indian_Society",
  "society.poverty": "Indian_Society",
  "society.globalisation": "Indian_Society",
  "society.communalism_regionalism": "Indian_Society",
  "society.diversity": "Indian_Society",
  "geography.physical": "Physical_Geography",
  "geography.resources": "World_Geography",
  "geography.industry_location": "World_Geography",
  "geography.geophysical_changes": "World_Geography",
  // GS2
  "polity.constitution": "Indian_Constitution",
  "polity.federalism": "Federal_Structure",
  "polity.parliament": "Parliament_and_State_Legislatures",
  "polity.judiciary": "Executive_and_Judiciary",
  "polity.executive": "Executive_and_Judiciary",
  "polity.local_government": "Federal_Structure",
  "polity.elections": "Representation_of_People",
  "polity.constitutional_bodies": "Constitutional_Bodies",
  "governance.policies": "Government_Policies",
  "governance.vulnerable_sections": "Social_Justice",
  "governance.health": "Social_Justice",
  "governance.education": "Social_Justice",
  "governance.poverty_hunger": "Social_Justice",
  "governance.transparency": "Governance",
  "governance.civil_services": "Governance",
  "governance.civil_society": "Development_Processes",
  "ir.neighbourhood": "International_Relations",
  "ir.groupings": "International_Relations",
  "ir.institutions": "International_Relations",
  "ir.developed_countries": "International_Relations",
  // GS3
  "economy.growth": "Indian_Economy",
  "economy.fiscal": "Indian_Economy",
  "economy.banking": "Indian_Economy",
  "economy.inclusive_growth": "Indian_Economy",
  "economy.infrastructure": "Infrastructure",
  "economy.industrial_policy": "Industrial_Policy",
  "economy.trade": "Indian_Economy",
  "agriculture.production": "Agriculture",
  "agriculture.msp_subsidies": "Agriculture",
  "agriculture.marketing": "Food_Processing",
  "agriculture.land_reforms": "Land_Reforms",
  "agriculture.allied": "Agriculture",
  "science_tech.space": "Science_and_Technology",
  "science_tech.it_ai": "Science_and_Technology",
  "science_tech.biotech": "Science_and_Technology",
  "science_tech.nano_ipr": "Science_and_Technology",
  "science_tech.defence_tech": "Science_and_Technology",
  "environment.conservation": "Environment_and_Ecology",
  "environment.pollution": "Environment_and_Ecology",
  "environment.climate": "Environment_and_Ecology",
  "environment.eia": "Environment_and_Ecology",
  "disaster.management": "Disaster_Management",
  "internal_security.extremism": "Internal_Security",
  "internal_security.state_non_state": "Internal_Security",
  "internal_security.forces": "Internal_Security",
  "internal_security.border": "Internal_Security",
  "internal_security.cyber": "Internal_Security",
  "internal_security.organised_crime": "Internal_Security",
  // GS4
  "ethics.public_administration": "Probity_in_Governance",
  "ethics.corporate_governance": "Public_Service_Ethics",
  "ethics.technology": "Ethics_and_Human_Interface",
  "ethics.general": "Human_Values",
};

export const ANGLES: Angle[] = [
  "legislation",
  "judgments",
  "committees",
  "schemes",
  "data_reports",
  "institutions",
  "events",
  "international",
  "discoveries",
];

export type Placement = {
  paper: Paper;
  domain: SyllabusDomain;
  subtopicId: string;
  subtopicLabel: string;
};

/** Paper, syllabus domain and label for a subtopic; undefined if the id is unknown or unmapped. */
export function placeSubtopic(subtopicId: string): Placement | undefined {
  const st = allSubtopics().find((s) => s.id === subtopicId);
  const domainId = SUBTOPIC_DOMAIN[subtopicId];
  const domain = SYLLABUS.find((d) => d.id === domainId && d.paper === st?.paper);
  if (!st || !domain) return undefined;
  return { paper: st.paper, domain, subtopicId: st.id, subtopicLabel: st.label };
}

/**
 * The hierarchy as the tagger sees it: each syllabus domain with its numbered
 * topics, and under it the current affairs subtopics that belong to it.
 */
export function hierarchyForPrompt(): string {
  const subs = allSubtopics();
  return SYLLABUS.map((d) => {
    const mine = subs.filter((s) => SUBTOPIC_DOMAIN[s.id] === d.id && s.paper === d.paper);
    if (mine.length === 0) return null;
    return [
      `${d.paper} > ${d.label}`,
      `  syllabus topics: ${d.topics.map((t, i) => `${i + 1}. ${t.label}`).join(" | ")}`,
      ...mine.map((s) => `  subtopic ${s.id}: ${s.label}`),
    ].join("\n");
  })
    .filter(Boolean)
    .join("\n");
}
