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
import { allSubtopics, type Angle, type Subtopic } from "../evaluation/currentAffairsTaxonomy";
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
  // Library-only subtopics (below)
  "polity.separation_of_powers": "Separation_of_Powers",
  "polity.regulators": "Statutory_and_Regulatory_Bodies",
  "economy.investment_models": "Investment_Models",
  "ethics.case_examples": "Case_Studies",
};

type LibrarySubtopic = Subtopic & { paper: "GS1" | "GS2" | "GS3" | "GS4"; topic: string };

/**
 * Subtopics the library uses on top of the research taxonomy, so every
 * syllabus.json domain has at least one (the research planner's list is
 * unchanged). Attitude, Aptitude, Emotional Intelligence and Moral Thinkers
 * are static; their real-life examples are filed under ethics.case_examples.
 */
export const LIBRARY_EXTRA_SUBTOPICS: LibrarySubtopic[] = [
  { id: "polity.separation_of_powers", label: "Separation of powers, dispute redressal, legislature-executive-judiciary friction", angles: ["judgments", "events", "committees"], sources: ["sci.gov.in", "scobserver.in", "livelaw.in", "prsindia.org", "sansad.in"], reviewed: false, paper: "GS2", topic: "Polity and Constitution" },
  { id: "polity.regulators", label: "Statutory and regulatory bodies (SEBI, TRAI, CCI, FSSAI, NHRC, tribunals)", angles: ["institutions", "legislation", "judgments", "data_reports"], sources: ["sebi.gov.in", "trai.gov.in", "cci.gov.in", "fssai.gov.in", "nhrc.nic.in", "prsindia.org", "livelaw.in"], reviewed: false, paper: "GS2", topic: "Polity and Constitution" },
  { id: "economy.investment_models", label: "Investment models: PPP, HAM, InvITs, asset monetisation, FDI", angles: ["schemes", "data_reports", "committees"], sources: ["niti.gov.in", "dea.gov.in", "dipam.gov.in", "investindia.gov.in", "dpiit.gov.in", "pppinindia.gov.in", "livemint.com"], reviewed: false, paper: "GS3", topic: "Economy" },
  { id: "ethics.case_examples", label: "Real-life examples of integrity, ethical dilemmas and their failures in public life (for case studies)", angles: ["events", "judgments", "committees"], sources: ["cvc.gov.in", "darpg.gov.in", "sci.gov.in", "livelaw.in", "lokpal.gov.in"], reviewed: false, paper: "GS4", topic: "Ethics" },
];

/** Every subtopic the library tags and sweeps: the research taxonomy plus the extras. */
export function librarySubtopics(): LibrarySubtopic[] {
  return [...allSubtopics(), ...LIBRARY_EXTRA_SUBTOPICS];
}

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
  const st = librarySubtopics().find((s) => s.id === subtopicId);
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
  const subs = librarySubtopics();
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
