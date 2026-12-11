// Short UPSC Mains writing tips shown while an answer is being evaluated.
// Plain language; one idea per tip. Paper-specific ones are mixed in first.

type Paper = "GS1" | "GS2" | "GS3" | "GS4";

const GENERAL = [
    "Underline the directive word first. \"Critically examine\" wants both sides and your own judgement; \"discuss\" wants a wider look.",
    "Start with a fact, a definition or a recent report, not with \"In today's world\".",
    "One simple diagram or flowchart can replace 40 words and catches the examiner's eye.",
    "Name your source: \"as per the Economic Survey\" is stronger than \"studies show\".",
    "Use subheadings that answer the question, not ones that only label it.",
    "End with a way forward that uses the question's own words, so the examiner sees you stayed on track.",
    "If the question has two parts, give each part its own heading. Examiners check for both.",
    "Keep to the word limit. A 10-marker is about 150 words, a 15-marker about 250.",
    "Points beat paragraphs in the body, but write each point as a full idea, not two or three words.",
    "Add one example from a state or district. It shows you know how things work on the ground.",
    "Leave a line between points. A clean page is easier to mark, and easier to give marks to.",
    "Quote a Supreme Court case, a committee or an article of the Constitution where it fits. One is enough.",
    "Balance matters: if you list problems, also list what is working before your way forward.",
    "Read the question twice before writing. Most lost marks come from answering a nearby question.",
];

const BY_PAPER: Record<Paper, string[]> = {
    GS1: [
        "History answers score more with dates, names and one line on why the event mattered.",
        "For society questions, use data like NFHS or Census figures instead of general claims.",
        "In geography, a quick map sketch with the places marked is often worth more than a paragraph.",
    ],
    GS2: [
        "For polity questions, name the article, the amendment or the case. It anchors your answer.",
        "In governance answers, mention the scheme, the ministry and one result it has shown.",
        "For international relations, give India's interest first, then the other country's view.",
    ],
    GS3: [
        "Economy answers need numbers: a growth rate, a share of GDP, or a budget figure.",
        "For environment questions, name a specific law, treaty or protected area.",
        "Security answers read better with a clear split: internal causes, external causes, way forward.",
    ],
    GS4: [
        "In ethics case studies, list the people affected before you list the options.",
        "Define the value in one line before using it. \"Integrity means…\" sets up your whole answer.",
        "Use an example from a real public servant or thinker to show the value in action.",
    ],
};

export function examTips(paper?: string | null): string[] {
    const extra = paper && paper in BY_PAPER ? BY_PAPER[paper as Paper] : [];
    // Paper-specific tips first, then the general ones in a stable shuffled order.
    const rest = [...GENERAL].sort((a, b) => (a.length * 7) % 13 - (b.length * 7) % 13);
    return [...extra, ...rest];
}
