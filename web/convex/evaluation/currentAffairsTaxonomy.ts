/**
 * Current-affairs taxonomy: GS paper → topic → subtopic.
 *
 * Each subtopic lists the angles a UPSC examiner usually rewards for that
 * area (most important first) and the sites to search, best first. The
 * research step classifies a question to one subtopic, then searches only
 * that subtopic's sources plus the CORE_SOURCES below.
 *
 * FIRST DRAFT: written from general UPSC practice, not yet reviewed.
 * Subtopics marked `reviewed: false` are guesses to refine. Edit freely:
 * add subtopics, reorder angles, add or drop sites. Domains are bare
 * hostnames ("pib.gov.in"); subdomains are included automatically.
 */

export type Angle =
  | "legislation" // bills, acts, amendments, ordinances, rules
  | "judgments" // Supreme Court / High Court / tribunal rulings
  | "committees" // committees, commissions, ARC, Law Commission, parliamentary panels
  | "schemes" // government schemes, missions, policies, programmes
  | "data_reports" // surveys, indices, official data, reports (India and global)
  | "institutions" // institutional changes, new bodies, reorganisation, appointments
  | "events" // recent incidents, crises, operations, elections
  | "international" // treaties, summits, groupings, global agreements
  | "discoveries"; // excavations, scientific findings, new evidence (history, S&T)

export const ANGLE_LABELS: Record<Angle, string> = {
  legislation: "Laws, bills and amendments",
  judgments: "Court judgments",
  committees: "Committees and commissions",
  schemes: "Schemes and policies",
  data_reports: "Data, surveys and reports",
  institutions: "Institutional changes",
  events: "Recent events",
  international: "International agreements and summits",
  discoveries: "New findings and discoveries",
};

export type Subtopic = {
  id: string;
  label: string;
  angles: Angle[];
  sources: string[];
  reviewed: boolean;
};

export type Topic = { id: string; label: string; subtopics: Subtopic[] };
export type Paper = { id: "GS1" | "GS2" | "GS3" | "GS4"; label: string; topics: Topic[] };

/** Always searched, whatever the subtopic.
 *  The Hindu and Indian Express block Anthropic's search crawler, so they
 *  can't be listed here; the research step also drops any other site the
 *  search tool refuses. */
export const CORE_SOURCES = [
  "pib.gov.in",
  "prsindia.org",
  "newsonair.gov.in",
  "ddnews.gov.in",
];

const s = (id: string, label: string, angles: Angle[], sources: string[]): Subtopic => ({
  id,
  label,
  angles,
  sources,
  reviewed: false,
});

export const TAXONOMY: Paper[] = [
  {
    id: "GS1",
    label: "Indian Heritage, History, Geography and Society",
    topics: [
      {
        id: "art_culture",
        label: "Art and culture",
        subtopics: [
          s("art_culture.heritage", "Heritage, monuments, art forms, UNESCO listings", ["discoveries", "international", "schemes", "institutions"], ["asi.nic.in", "indiaculture.gov.in", "whc.unesco.org", "ich.unesco.org", "downtoearth.org.in"]),
        ],
      },
      {
        id: "history",
        label: "History",
        subtopics: [
          s("history.ancient_medieval", "Ancient and medieval India", ["discoveries", "data_reports"], ["asi.nic.in", "indiaculture.gov.in", "frontline.thehindu.com"]),
          s("history.modern", "Modern India and freedom struggle (incl. anniversaries)", ["events", "schemes", "discoveries"], ["indiaculture.gov.in", "nationalarchives.nic.in", "frontline.thehindu.com"]),
          s("history.post_independence", "Post-independence consolidation", ["events", "committees", "legislation"], ["frontline.thehindu.com", "mha.gov.in"]),
          s("history.world", "World history", ["events", "international"], ["un.org", "frontline.thehindu.com"]),
        ],
      },
      {
        id: "society",
        label: "Indian society",
        subtopics: [
          s("society.women", "Women, gender and women's organisations", ["data_reports", "legislation", "judgments", "schemes"], ["wcd.gov.in", "mospi.gov.in", "ncw.nic.in", "unwomen.org", "weforum.org"]),
          s("society.population", "Population, demography, migration, ageing", ["data_reports", "schemes", "committees"], ["censusindia.gov.in", "mospi.gov.in", "mohfw.gov.in", "unfpa.org", "population.un.org"]),
          s("society.urbanisation", "Urbanisation, its problems and remedies", ["data_reports", "schemes", "committees"], ["mohua.gov.in", "niti.gov.in", "worldbank.org", "downtoearth.org.in"]),
          s("society.poverty", "Poverty and developmental issues", ["data_reports", "schemes", "committees"], ["niti.gov.in", "mospi.gov.in", "worldbank.org", "hdr.undp.org"]),
          s("society.globalisation", "Effects of globalisation on society", ["data_reports", "events"], ["worldbank.org", "undp.org", "downtoearth.org.in"]),
          s("society.communalism_regionalism", "Communalism, regionalism, secularism", ["judgments", "events", "committees"], ["sci.gov.in", "livelaw.in", "mha.gov.in"]),
          s("society.diversity", "Diversity, caste, tribes, social empowerment", ["judgments", "legislation", "data_reports", "schemes"], ["socialjustice.gov.in", "tribal.nic.in", "sci.gov.in", "livelaw.in"]),
        ],
      },
      {
        id: "geography",
        label: "Geography",
        subtopics: [
          s("geography.physical", "Physical geography (earthquakes, cyclones, monsoon, oceans, glaciers)", ["events", "data_reports", "discoveries"], ["mausam.imd.gov.in", "incois.gov.in", "ndma.gov.in", "wmo.int", "downtoearth.org.in", "isro.gov.in"]),
          s("geography.resources", "Distribution of natural resources (minerals, water, energy)", ["data_reports", "schemes", "legislation", "international"], ["mines.gov.in", "jalshakti-dowr.gov.in", "mnre.gov.in", "iea.org", "downtoearth.org.in"]),
          s("geography.industry_location", "Location of industries and its factors", ["data_reports", "schemes", "events"], ["dpiit.gov.in", "niti.gov.in", "mospi.gov.in"]),
          s("geography.geophysical_changes", "Geographical features and changes (water bodies, ice caps, flora and fauna)", ["data_reports", "events", "international"], ["ipcc.ch", "unep.org", "moef.gov.in", "downtoearth.org.in"]),
        ],
      },
    ],
  },
  {
    id: "GS2",
    label: "Governance, Constitution, Polity, Social Justice and International Relations",
    topics: [
      {
        id: "polity",
        label: "Polity and Constitution",
        subtopics: [
          s("polity.constitution", "Constitution: features, amendments, basic structure", ["legislation", "judgments", "committees"], ["sci.gov.in", "livelaw.in", "barandbench.com", "legislative.gov.in", "lawcommissionofindia.nic.in"]),
          s("polity.federalism", "Centre-state relations, federalism, governors, finance commission", ["judgments", "committees", "legislation", "events"], ["sci.gov.in", "livelaw.in", "fincomindia.nic.in", "interstatecouncil.gov.in"]),
          s("polity.parliament", "Parliament and state legislatures", ["legislation", "committees", "data_reports", "events"], ["sansad.in", "prsindia.org", "legislative.gov.in"]),
          s("polity.judiciary", "Supreme Court, High Courts, judicial appointments and reform", ["judgments", "committees", "institutions", "data_reports"], ["sci.gov.in", "livelaw.in", "barandbench.com", "scobserver.in", "njdg.ecourts.gov.in", "lawcommissionofindia.nic.in"]),
          s("polity.executive", "Executive, ministries, pressure groups", ["institutions", "committees", "judgments"], ["cabsec.gov.in", "dopt.gov.in", "darpg.gov.in"]),
          s("polity.local_government", "Panchayats and municipalities", ["schemes", "data_reports", "committees", "judgments"], ["panchayat.gov.in", "mohua.gov.in", "egramswaraj.gov.in", "rbi.org.in", "niti.gov.in"]),
          s("polity.elections", "Elections, Representation of People Act, electoral reform", ["legislation", "judgments", "committees", "events"], ["eci.gov.in", "adrindia.org", "sci.gov.in", "livelaw.in", "lawcommissionofindia.nic.in"]),
          s("polity.constitutional_bodies", "Constitutional, statutory, regulatory and quasi-judicial bodies", ["institutions", "judgments", "legislation", "data_reports"], ["cag.gov.in", "upsc.gov.in", "nhrc.nic.in", "cvc.gov.in", "sci.gov.in", "livelaw.in"]),
        ],
      },
      {
        id: "governance",
        label: "Governance and social justice",
        subtopics: [
          s("governance.policies", "Government policies and interventions, their design and implementation", ["schemes", "data_reports", "committees"], ["niti.gov.in", "pib.gov.in", "cag.gov.in", "accountabilityindia.in"]),
          s("governance.vulnerable_sections", "Welfare schemes for vulnerable sections (SC/ST, minorities, disabled, elderly, children)", ["schemes", "legislation", "judgments", "data_reports"], ["socialjustice.gov.in", "tribal.nic.in", "minorityaffairs.gov.in", "wcd.gov.in", "depwd.gov.in"]),
          s("governance.health", "Health", ["schemes", "data_reports", "legislation", "international"], ["mohfw.gov.in", "icmr.gov.in", "nhm.gov.in", "who.int", "rchiips.org"]),
          s("governance.education", "Education and human resources", ["schemes", "data_reports", "legislation", "committees"], ["education.gov.in", "asercentre.org", "udiseplus.gov.in", "ugc.gov.in"]),
          s("governance.poverty_hunger", "Poverty and hunger", ["data_reports", "schemes", "legislation"], ["niti.gov.in", "dfpd.gov.in", "fao.org", "wfp.org"]),
          s("governance.transparency", "Transparency, accountability, e-governance, citizen charters, RTI", ["legislation", "judgments", "schemes", "committees"], ["darpg.gov.in", "meity.gov.in", "cic.gov.in", "sci.gov.in", "livelaw.in"]),
          s("governance.civil_services", "Role of civil services in democracy", ["committees", "institutions", "events"], ["dopt.gov.in", "darpg.gov.in", "upsc.gov.in"]),
          s("governance.civil_society", "NGOs, SHGs, cooperatives, civil society", ["schemes", "legislation", "data_reports"], ["cooperation.gov.in", "aajeevika.gov.in", "fcraonline.nic.in", "rural.gov.in"]),
        ],
      },
      {
        id: "ir",
        label: "International relations",
        subtopics: [
          s("ir.neighbourhood", "India and its neighbourhood", ["international", "events", "institutions"], ["mea.gov.in", "orfonline.org", "idsa.in", "gatewayhouse.in", "thediplomat.com"]),
          s("ir.groupings", "Bilateral, regional and global groupings (QUAD, BRICS, SCO, G20)", ["international", "events"], ["mea.gov.in", "orfonline.org", "g20.org", "idsa.in"]),
          s("ir.institutions", "International institutions (UN, WTO, IMF, World Bank) and their reform", ["international", "data_reports", "institutions"], ["un.org", "wto.org", "imf.org", "worldbank.org", "mea.gov.in"]),
          s("ir.developed_countries", "Effect of policies of developed countries; diaspora", ["international", "events", "data_reports"], ["mea.gov.in", "orfonline.org", "migrationdataportal.org"]),
        ],
      },
    ],
  },
  {
    id: "GS3",
    label: "Technology, Economy, Environment, Biodiversity, Security and Disaster Management",
    topics: [
      {
        id: "economy",
        label: "Economy",
        subtopics: [
          s("economy.growth", "Growth, development, planning, employment", ["data_reports", "schemes", "committees"], ["indiabudget.gov.in", "mospi.gov.in", "niti.gov.in", "rbi.org.in", "imf.org", "worldbank.org"]),
          s("economy.fiscal", "Budget, taxation, fiscal policy, GST", ["data_reports", "legislation", "committees"], ["indiabudget.gov.in", "finmin.nic.in", "gstcouncil.gov.in", "fincomindia.nic.in", "rbi.org.in"]),
          s("economy.banking", "Banking, monetary policy, financial markets, inflation", ["data_reports", "institutions", "legislation"], ["rbi.org.in", "sebi.gov.in", "financialservices.gov.in", "bis.org"]),
          s("economy.inclusive_growth", "Inclusive growth and financial inclusion", ["schemes", "data_reports"], ["financialservices.gov.in", "rbi.org.in", "pmjdy.gov.in", "niti.gov.in"]),
          s("economy.infrastructure", "Infrastructure: energy, ports, roads, airports, railways", ["schemes", "data_reports", "events"], ["morth.nic.in", "shipmin.gov.in", "civilaviation.gov.in", "indianrailways.gov.in", "powermin.gov.in", "mnre.gov.in"]),
          s("economy.industrial_policy", "Industrial policy, liberalisation, MSMEs, investment models", ["schemes", "legislation", "data_reports"], ["dpiit.gov.in", "msme.gov.in", "commerce.gov.in", "niti.gov.in"]),
          s("economy.trade", "External sector, trade, WTO", ["data_reports", "international", "schemes"], ["commerce.gov.in", "dgft.gov.in", "wto.org", "rbi.org.in"]),
        ],
      },
      {
        id: "agriculture",
        label: "Agriculture",
        subtopics: [
          s("agriculture.production", "Cropping patterns, irrigation, inputs, technology in aid of farmers", ["schemes", "data_reports", "discoveries"], ["agriwelfare.gov.in", "icar.org.in", "pmksy.gov.in", "fao.org"]),
          s("agriculture.msp_subsidies", "MSP, subsidies, PDS, buffer stocks, food security", ["schemes", "committees", "data_reports", "legislation"], ["agriwelfare.gov.in", "dfpd.gov.in", "cacp.da.gov.in", "fci.gov.in"]),
          s("agriculture.marketing", "Agricultural marketing, e-NAM, supply chains, food processing", ["schemes", "legislation", "data_reports"], ["agriwelfare.gov.in", "enam.gov.in", "mofpi.gov.in"]),
          s("agriculture.land_reforms", "Land reforms", ["legislation", "schemes", "judgments"], ["dolr.gov.in", "rural.gov.in", "sci.gov.in"]),
          s("agriculture.allied", "Animal husbandry, fisheries, economics of animal rearing", ["schemes", "data_reports"], ["dahd.gov.in", "dof.gov.in", "fao.org"]),
        ],
      },
      {
        id: "science_tech",
        label: "Science and technology",
        subtopics: [
          s("science_tech.space", "Space", ["events", "discoveries", "institutions", "international"], ["isro.gov.in", "inspace.gov.in", "nasa.gov", "esa.int"]),
          s("science_tech.it_ai", "IT, computers, AI, robotics, semiconductors, quantum", ["schemes", "legislation", "events", "international"], ["meity.gov.in", "dst.gov.in", "indiaai.gov.in", "oecd.ai"]),
          s("science_tech.biotech", "Biotechnology, health technology, genome editing", ["discoveries", "legislation", "schemes"], ["dbtindia.gov.in", "icmr.gov.in", "nature.com", "who.int"]),
          s("science_tech.nano_ipr", "Nanotechnology, IPR and indigenisation", ["legislation", "data_reports", "international"], ["dpiit.gov.in", "ipindia.gov.in", "wipo.int", "dst.gov.in"]),
          s("science_tech.defence_tech", "Defence technology and indigenisation", ["events", "schemes", "institutions"], ["drdo.gov.in", "mod.gov.in", "idsa.in"]),
        ],
      },
      {
        id: "environment",
        label: "Environment and biodiversity",
        subtopics: [
          s("environment.conservation", "Conservation, biodiversity, protected areas", ["legislation", "schemes", "data_reports", "international"], ["moef.gov.in", "wii.gov.in", "iucn.org", "cbd.int", "downtoearth.org.in"]),
          s("environment.pollution", "Pollution (air, water, plastic) and degradation", ["data_reports", "judgments", "schemes", "legislation"], ["cpcb.nic.in", "moef.gov.in", "greentribunal.gov.in", "cseindia.org", "downtoearth.org.in"]),
          s("environment.climate", "Climate change, COP and global negotiations", ["international", "data_reports", "schemes"], ["unfccc.int", "ipcc.ch", "unep.org", "moef.gov.in", "downtoearth.org.in"]),
          s("environment.eia", "Environmental impact assessment and green clearances", ["legislation", "judgments", "committees"], ["moef.gov.in", "parivesh.nic.in", "greentribunal.gov.in", "livelaw.in"]),
        ],
      },
      {
        id: "disaster",
        label: "Disaster management",
        subtopics: [
          s("disaster.management", "Disasters and disaster management (floods, heatwaves, landslides, cyclones)", ["events", "data_reports", "legislation", "institutions"], ["ndma.gov.in", "nidm.gov.in", "mausam.imd.gov.in", "undrr.org", "downtoearth.org.in"]),
        ],
      },
      {
        id: "internal_security",
        label: "Internal security",
        subtopics: [
          s("internal_security.extremism", "Left-wing extremism and development", ["events", "data_reports", "schemes"], ["mha.gov.in", "satp.org", "idsa.in"]),
          s("internal_security.state_non_state", "State and non-state actors, terrorism, insurgency in the Northeast and J&K", ["events", "legislation", "institutions", "judgments"], ["mha.gov.in", "nia.gov.in", "satp.org", "idsa.in", "orfonline.org"]),
          s("internal_security.forces", "Security forces and agencies, their mandate and coordination", ["institutions", "committees", "legislation", "events"], ["mha.gov.in", "bsf.gov.in", "crpf.gov.in", "itbpolice.nic.in", "ssb.gov.in", "idsa.in", "orfonline.org"]),
          s("internal_security.border", "Border management", ["institutions", "events", "schemes", "committees"], ["mha.gov.in", "bsf.gov.in", "idsa.in", "orfonline.org"]),
          s("internal_security.cyber", "Cyber security, communication networks, social media", ["legislation", "events", "institutions", "data_reports"], ["cert-in.org.in", "meity.gov.in", "mha.gov.in", "orfonline.org"]),
          s("internal_security.organised_crime", "Money laundering, organised crime, terror financing", ["legislation", "judgments", "international", "events"], ["enforcementdirectorate.gov.in", "fiuindia.gov.in", "fatf-gafi.org", "sci.gov.in", "livelaw.in"]),
        ],
      },
    ],
  },
  {
    id: "GS4",
    label: "Ethics, Integrity and Aptitude",
    topics: [
      {
        id: "ethics",
        label: "Ethics",
        subtopics: [
          s("ethics.public_administration", "Ethics in public administration, probity, accountability", ["committees", "judgments", "events", "legislation"], ["darpg.gov.in", "cvc.gov.in", "sci.gov.in", "livelaw.in"]),
          s("ethics.corporate_governance", "Corporate governance and ethics", ["events", "legislation", "committees"], ["sebi.gov.in", "mca.gov.in"]),
          s("ethics.technology", "Ethics of technology, AI and data", ["legislation", "events", "international"], ["meity.gov.in", "unesco.org", "oecd.ai"]),
          s("ethics.general", "Values, attitude, emotional intelligence, thinkers (usually static)", ["events"], []),
        ],
      },
    ],
  },
];

export function allSubtopics(): (Subtopic & { paper: Paper["id"]; topic: string })[] {
  return TAXONOMY.flatMap((p) =>
    p.topics.flatMap((t) => t.subtopics.map((st) => ({ ...st, paper: p.id, topic: t.label }))),
  );
}

export function findSubtopic(id: string) {
  return allSubtopics().find((st) => st.id === id);
}

/** Compact listing for the planner prompt: one line per subtopic. */
export function taxonomyForPrompt(paper?: Paper["id"] | null): string {
  return allSubtopics()
    .filter((st) => !paper || st.paper === paper)
    .map((st) => `${st.id} | ${st.paper} > ${st.topic} > ${st.label} | angles: ${st.angles.join(", ")}`)
    .join("\n");
}

/** Sources to search for a subtopic: its own first, then the core list. */
export function sourcesFor(subtopicId: string): string[] {
  const st = findSubtopic(subtopicId);
  return [...new Set([...(st?.sources ?? []), ...CORE_SOURCES])];
}
