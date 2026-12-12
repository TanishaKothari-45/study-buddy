/**
 * Past-year UPSC Mains questions students can pick on the evaluate page.
 *
 * Grouped by the 40 syllabus domains in web/syllabus.json (same ids the answer
 * tagger uses). The picker shows the first 2 a student hasn't attempted in each
 * domain, so order within a domain = order they are offered. Add more freely:
 * ids must stay stable once live (saved answers point to them).
 *
 * Wording was written from memory of the papers and needs a human check before
 * public launch (see PR). GS4 case studies are left out: they are 20 marks and the
 * app only grades 10 or 15. 12.5-mark questions (2013-2016) are offered as 15.
 */
export type BankPaper = "GS1" | "GS2" | "GS3" | "GS4";

export type BankQuestion = {
  id: string;
  paper: BankPaper;
  /** Domain id from web/syllabus.json. */
  domain: string;
  year: number;
  marks: 10 | 15;
  text: string;
};

/** Short, student-friendly names for the syllabus domains. */
export const DOMAIN_NAMES: Record<string, string> = {
  Indian_Heritage_and_Culture: "Art & culture",
  Modern_Indian_History: "Modern history",
  Post_Independence_India: "Post-independence India",
  World_History: "World history",
  Indian_Society: "Society",
  Physical_Geography: "Physical geography",
  World_Geography: "World & economic geography",
  Indian_Constitution: "Constitution",
  Federal_Structure: "Federalism",
  Separation_of_Powers: "Separation of powers",
  Parliament_and_State_Legislatures: "Parliament & legislatures",
  Executive_and_Judiciary: "Executive & judiciary",
  Representation_of_People: "Elections",
  Constitutional_Bodies: "Constitutional bodies",
  Statutory_and_Regulatory_Bodies: "Statutory & regulatory bodies",
  Government_Policies: "Government policies",
  Development_Processes: "Development, SHGs & NGOs",
  Social_Justice: "Social justice",
  Governance: "Governance",
  International_Relations: "International relations",
  Indian_Economy: "Economy",
  Agriculture: "Agriculture",
  Food_Processing: "Food processing",
  Land_Reforms: "Land reforms",
  Industrial_Policy: "Industry",
  Infrastructure: "Infrastructure & energy",
  Investment_Models: "Investment models",
  Science_and_Technology: "Science & tech",
  Environment_and_Ecology: "Environment",
  Disaster_Management: "Disaster management",
  Internal_Security: "Internal security",
  Ethics_and_Human_Interface: "Ethics & human interface",
  Human_Values: "Human values",
  Attitude: "Attitude",
  Aptitude_and_Foundational_Values: "Foundational values",
  Emotional_Intelligence: "Emotional intelligence",
  Moral_Thinkers: "Thinkers & quotes",
  Public_Service_Ethics: "Public service ethics",
  Probity_in_Governance: "Probity in governance",
  Case_Studies: "Case studies",
};

type Row = [year: number, marks: 10 | 15, text: string];

const RAW: Record<BankPaper, Record<string, Row[]>> = {
  GS1: {
    Indian_Heritage_and_Culture: [
      [2022, 15, "Discuss the main contributions of Gupta period and Chola period to Indian heritage and culture."],
      [2020, 15, "Indian philosophy and tradition played a significant role in conceiving and shaping the monuments and their art in India. Discuss."],
      [2019, 10, "Highlight the Central Asian and Greco-Bactrian elements in the Gandhara art."],
      [2018, 10, "Safeguarding the Indian art heritage is the need of the moment. Comment."],
    ],
    Modern_Indian_History: [
      [2023, 10, "Evaluate the policies of Lord Curzon and their long term implications on the national movement."],
      [2019, 15, "Examine the linkages between the nineteenth century's 'Indian Renaissance' and the emergence of national identity."],
      [2017, 10, "Why did the 'Moderates' fail to carry conviction with the nation about their proclaimed ideology and political goals by the end of the nineteenth century?"],
      [2017, 15, "Highlight the importance of the new objectives that got added to the vision of Indian independence since the twenties of the last century."],
    ],
    Post_Independence_India: [
      [2013, 10, "Critically examine the compulsions which prompted India to play a decisive role in the emergence of Bangladesh."],
      [2013, 10, "Critically discuss the objectives of Bhoodan and Gramdan movements initiated by Acharya Vinoba Bhave and their success."],
      [2013, 10, "Analyse the circumstances that led to the Tashkent Agreement in 1966. Discuss the highlights of the agreement."],
    ],
    World_History: [
      [2017, 10, "What problems were germane to the decolonization process of the Malay Peninsula?"],
      [2015, 15, "To what extent can Germany be held responsible for causing the two World Wars? Discuss critically."],
      [2014, 10, "The New Economic Policy – 1921 of Lenin had influenced the policies adopted by India soon after independence. Evaluate."],
    ],
    Indian_Society: [
      [2023, 10, "Do you think marriage as a sacrament is losing its value in modern India?"],
      [2020, 15, "Is diversity and pluralism in India under threat due to globalisation? Justify your answer."],
      [2019, 10, "What are the continued challenges for women in India against time and space?"],
      [2015, 15, "Discuss the positive and negative effects of globalization on women in India."],
    ],
    Physical_Geography: [
      [2022, 10, "Discuss the meaning of colour-coded weather warnings for cyclone prone areas given by India Meteorological Department."],
      [2021, 15, "How do the melting of the Arctic ice and glaciers of the Antarctic differently affect the weather patterns and human activities on the Earth? Explain."],
      [2014, 10, "Explain the formation of thousands of islands in Indonesian and Philippines archipelagos."],
    ],
    World_Geography: [
      [2022, 15, "What are the forces that influence ocean currents? Describe their role in fishing industry of the world."],
      [2021, 10, "Despite India being one of the countries of Gondwanaland, its mining industry contributes much less to its Gross Domestic Product (GDP) in percentage. Discuss."],
      [2014, 10, "Account for the change in the spatial pattern of the Iron and Steel industry in the world."],
    ],
  },
  GS2: {
    Indian_Constitution: [
      [2023, 15, "Explain the constitutional perspectives of Gender Justice with the help of relevant Constitutional Provisions and case laws."],
      [2023, 10, "Discuss each adjective attached to the word 'Republic' in the 'Preamble'. Are they defendable in the present circumstances?"],
      [2017, 15, "Examine the scope of Fundamental Rights in the light of the latest judgement of the Supreme Court on Right to Privacy."],
      [2015, 15, "Discuss the possible factors that inhibit India from enacting for its citizens a uniform civil code as provided for in the Directive Principles of State Policy."],
    ],
    Federal_Structure: [
      [2019, 10, "From the resolution of contentious issues regarding distribution of legislative powers by the courts, 'Principle of Federal Supremacy' and 'Harmonious Construction' have emerged. Explain."],
      [2015, 15, "The concept of cooperative federalism has been increasingly emphasised in recent years. Highlight the drawbacks in the existing structure and the extent to which cooperative federalism would answer the shortcomings."],
      [2014, 15, "Though the federal principle is dominant in our Constitution and that principle is one of its basic features, but it is equally true that federalism under the Indian Constitution leans in favour of a strong Centre, a feature that militates against the concept of strong federalism. Discuss."],
    ],
    Separation_of_Powers: [
      [2020, 15, "Judicial Legislation is antithetical to the doctrine of separation of powers as envisaged in the Indian Constitution. In this context justify the filing of large number of public interest petitions praying for issuing guidelines to executive authorities."],
      [2019, 10, "Do you think that the Constitution of India does not accept the principle of strict separation of powers, rather it is based on the principle of 'checks and balances'? Explain."],
      [2013, 10, "The Supreme Court of India keeps a check on arbitrary power of the Parliament in amending the Constitution. Discuss critically."],
    ],
    Parliament_and_State_Legislatures: [
      [2023, 15, "Explain the structure of the Parliamentary Committee system. How far have the financial committees helped in the institutionalisation of Indian Parliament?"],
      [2020, 10, "'Once a speaker, always a speaker'. Do you think this practice should be adopted to impart objectivity to the office of the Speaker of Lok Sabha? What could be its implications for the robust functioning of parliamentary business in India?"],
      [2019, 10, "Individual Parliamentarian's role as the national lawmaker is on a decline, which in turn, has adversely impacted the quality of debates and their outcome. Discuss."],
      [2014, 15, "The 'Powers, Privileges and Immunities of Parliament and its Members' as envisaged in Article 105 of the Constitution leave room for a large number of uncodified and unenumerated privileges to continue. Assess the reasons for the absence of legal codification of the 'parliamentary privileges'. How can this problem be addressed?"],
    ],
    Executive_and_Judiciary: [
      [2018, 10, "Whether the Supreme Court Judgement (July 2018) can settle the political tussle between the Lt. Governor and elected government of Delhi? Examine."],
      [2017, 15, "Critically examine the Supreme Court's judgement on 'National Judicial Appointments Commission Act, 2014' with reference to appointment of judges of higher judiciary in India."],
      [2014, 15, "Instances of President's delay in commuting death sentences have come under public debate as denial of justice. Should there be a time limit specified for the President to accept/reject such petitions? Analyse."],
    ],
    Representation_of_People: [
      [2022, 15, "Discuss the procedures to decide the disputes arising out of the election of a Member of the Parliament or State Legislature under The Representation of the People Act, 1951. What are the grounds on which the election of any returned candidate may be declared void? What remedy is available to the aggrieved party against the decision? Refer to the case laws."],
      [2018, 15, "In the light of recent controversy regarding the use of Electronic Voting Machines (EVM), what are the challenges before the Election Commission of India to ensure the trustworthiness of elections in India?"],
      [2017, 15, "Simultaneous election to the Lok Sabha and the State Assemblies will limit the amount of time and money spent in electioneering but it will reduce the government's accountability to the people. Discuss."],
    ],
    Constitutional_Bodies: [
      [2022, 10, "Discuss the role of the National Commission for Backward Classes in the wake of its transformation from a statutory body to a constitutional body."],
      [2018, 15, "'The Comptroller and Auditor General (CAG) has a very vital role to play.' Explain how this is reflected in the method and terms of his appointment as well as the range of powers he can exercise."],
      [2018, 10, "How is the Finance Commission of India constituted? What do you know about the terms of reference of the recently constituted Finance Commission? Discuss."],
    ],
    Statutory_and_Regulatory_Bodies: [
      [2021, 15, "The jurisdiction of the Central Bureau of Investigation (CBI) regarding lodging an FIR and conducting probe within a particular State is being questioned by various States. However, the power of the States to withhold consent to the CBI is not absolute. Explain with special reference to the federal character of India."],
      [2021, 15, "Though the Human Rights Commissions have contributed immensely to the protection of human rights in India, yet they have failed to assert themselves against the mighty and powerful. Analysing their structural and practical limitations, suggest remedial measures."],
      [2013, 10, "'A national Lokpal, however strong it may be, cannot resolve the problems of immorality in public affairs.' Discuss."],
    ],
    Government_Policies: [
      [2021, 10, "'Earn while you learn' scheme needs to be strengthened to make vocational education and skill training meaningful. Comment."],
      [2020, 15, "National Education Policy 2020 is in conformity with the Sustainable Development Goal-4 (2030). It intends to restructure and reorient education system in India. Critically examine the statement."],
      [2015, 15, "Public health system has limitations in providing universal health coverage. Do you think that private sector could help in bridging the gap? What other viable alternatives would you suggest?"],
    ],
    Development_Processes: [
      [2021, 10, "Can the vicious cycle of gender inequality, poverty and malnutrition be broken through microfinancing of women SHGs? Explain with examples."],
      [2021, 15, "Can Civil Society and Non-Governmental Organisations present an alternative model of public service delivery to benefit the common citizen? Discuss the challenges of this alternative model."],
      [2017, 10, "The penetration of Self Help Groups (SHGs) in rural areas in promoting participation in development programmes is facing socio-cultural hurdles. Examine."],
    ],
    Social_Justice: [
      [2019, 15, "Despite consistent experience of high growth, India still goes with the lowest indicators of human development. Examine the issues that make balanced and inclusive development elusive."],
      [2017, 10, "Does the Rights of Persons with Disabilities Act, 2016 ensure effective mechanism for empowerment and inclusion of the intended beneficiaries in the society? Discuss."],
      [2015, 15, "Does the right to clean environment entail legal regulations on burning crackers during Diwali? Discuss in the light of Article 21 of the Indian Constitution and judgement(s) of the apex court in this regard."],
    ],
    Governance: [
      [2023, 15, "E-governance is not just about the routine application of digital technology in service delivery process. It is as much about multifarious interactions for ensuring transparency and accountability. In this context evaluate the role of the 'Interactive Service Model' of e-governance."],
      [2018, 15, "'Citizens charter is an ideal instrument of organisational transparency and accountability, but it has its own limitations.' Identify limitations and suggest measures for greater effectiveness of the citizens charter."],
      [2019, 15, "'In the context of neo-liberal paradigm of developmental planning, multi-level planning is expected to make operations cost effective and remove many implementation blockages.' Discuss."],
    ],
    International_Relations: [
      [2020, 10, "'Indian Diaspora has a decisive role to play in the politics and economy of America and European Countries.' Comment with examples."],
      [2020, 10, "What is the significance of Indo-US defence deals over Indo-Russian defence deals? Discuss with reference to stability in the Indo-Pacific region."],
      [2019, 15, "'The long-sustained image of India as a leader of the oppressed and marginalised nations has disappeared on account of its new found role in the emerging global order.' Elaborate."],
      [2017, 15, "'China is using its economic relations and positive trade surplus as tools to develop potential military power status in Asia.' In the light of this statement, discuss its impact on India as her neighbour."],
    ],
  },
  GS3: {
    Indian_Economy: [
      [2022, 15, "Is inclusive growth possible under market economy? State the significance of financial inclusion in achieving economic growth in India."],
      [2021, 10, "Do you agree that the Indian economy has recently experienced V-shaped recovery? Give reasons in support of your answer."],
      [2020, 15, "Explain the rationale behind the Goods and Services Tax (Compensation to States) Act of 2017. How has COVID-19 impacted the GST compensation fund and created new federal tensions?"],
      [2021, 10, "Distinguish between 'Capital Budget' and 'Revenue Budget'. Explain the components of both these Budgets."],
    ],
    Agriculture: [
      [2020, 15, "What are the major factors responsible for making rice-wheat system a success? In spite of this success how has this system become bane in India?"],
      [2019, 10, "What are the reformative steps taken by the Government to make food grain distribution system more effective?"],
      [2018, 15, "How has the emphasis on certain crops brought about changes in cropping patterns in recent past? Elaborate the emphasis on millets production and consumption."],
    ],
    Food_Processing: [
      [2020, 15, "What are the challenges and opportunities of food processing sector in the country? How can income of the farmers be substantially increased by encouraging food processing?"],
      [2018, 15, "Examine the role of supermarkets in supply chain management of fruits, vegetables and food items. How do they eliminate number of intermediaries?"],
      [2017, 10, "What are the reasons for poor acceptance of cost effective small processing unit? How the food processing unit will be helpful to uplift the socio-economic status of poor farmers?"],
    ],
    Land_Reforms: [
      [2016, 15, "Discuss the role of land reforms in agricultural development. Identify the factors that were responsible for the success of land reforms in India."],
      [2015, 15, "In view of the declining average size of land holdings in India which has made agriculture non-viable for a majority of farmers, should contract farming and land leasing be promoted in agriculture? Critically evaluate the pros and cons."],
      [2013, 10, "Establish the relationship between land reforms, agriculture productivity and elimination of poverty in the Indian economy. Discuss the difficulties in designing and implementation of agriculture friendly land reforms in India."],
    ],
    Industrial_Policy: [
      [2017, 15, "'Industrial growth rate has lagged behind in the overall growth of Gross-Value-Added (GVA) in the post-reform period.' Give reasons. How far are the recent changes in Industrial Policy capable of increasing the industrial growth rate?"],
      [2017, 10, "Account for the failure of manufacturing sector in achieving the goal of labour-intensive exports rather than capital-intensive exports. Suggest measures for more labour-intensive rather than capital-intensive exports."],
      [2014, 15, "Normally countries shift from agriculture to industry and then later to services, but India shifted directly from agriculture to services. What are the reasons for the huge growth of services vis-a-vis industry in the country? Can India become a developed country without a strong industrial base?"],
    ],
    Infrastructure: [
      [2022, 15, "Why is Public Private Partnership (PPP) required in infrastructural projects? Examine the role of PPP model in the redevelopment of Railway Stations in India."],
      [2021, 10, "Explain the purpose of the Green Grid Initiative launched at World Leaders Summit of the COP26 UN Climate Change Conference in Glasgow in November, 2021. When was this idea first floated in the International Solar Alliance (ISA)?"],
      [2017, 15, "Examine the developments of Airports in India through joint ventures under Public-Private Partnership (PPP) model. What are the challenges faced by the authorities in this regard?"],
    ],
    Investment_Models: [
      [2020, 15, "Explain the meaning of investment in an economy in terms of capital formation. Discuss the factors to be considered while designing a concession agreement between a public entity and a private entity."],
      [2014, 15, "Foreign Direct Investment in the defence sector is now set to be liberalized. What influence this is expected to have on Indian defence and economy in the short and long run?"],
    ],
    Science_and_Technology: [
      [2022, 15, "What is the basic principle behind vaccine development? How do vaccines work? What approaches were adopted by the Indian vaccine manufacturers to produce COVID-19 vaccines?"],
      [2021, 10, "How is the S-400 air defence system technically superior to any other system presently available in the world?"],
      [2021, 15, "What are the research and developmental achievements in applied biotechnology? How will these achievements help to uplift the poorer sections of the society?"],
    ],
    Environment_and_Ecology: [
      [2022, 15, "Discuss global warming and mention its effects on the global climate. Explain the control measures to bring down the level of greenhouse gases which cause global warming, in the light of the Kyoto Protocol, 1997."],
      [2021, 15, "Describe the major outcomes of the 26th session of the Conference of the Parties (COP) to the United Nations Framework Convention on Climate Change (UNFCCC). What are the commitments made by India in this conference?"],
      [2014, 15, "Environmental Impact Assessment studies are increasingly undertaken before a project is cleared by the Government. Discuss the environmental impacts of coal-fired thermal plants located at coal pitheads."],
    ],
    Disaster_Management: [
      [2020, 10, "Discuss the recent measures initiated in disaster management by the Government of India departing from the earlier reactive approach."],
      [2019, 15, "Vulnerability is an essential element for defining disaster impacts and its threat to people. How and in what ways can vulnerability to disasters be characterized? Discuss different types of vulnerability with reference to disasters."],
      [2018, 15, "Describe various measures taken in India for Disaster Risk Reduction (DRR) before and after signing 'Sendai Framework for DRR (2015-2030)'. How is this framework different from 'Hyogo Framework for Action, 2005'?"],
    ],
    Internal_Security: [
      [2022, 15, "What are the different elements of cyber security? Keeping in view the challenges in cyber security, examine the extent to which India has successfully developed a comprehensive National Cyber Security Strategy."],
      [2021, 15, "Analyse the multidimensional challenges posed by external state and non-state actors, to the internal security of India. Also discuss measures required to be taken to combat these threats."],
      [2018, 10, "Left Wing Extremism (LWE) is showing a downward trend, but still affects many parts of the country. Briefly explain the Government of India's approach to counter the challenges posed by LWE."],
    ],
  },
  GS4: {
    Ethics_and_Human_Interface: [
      [2019, 10, "In the context of defence services, 'patriotism' demands readiness to even lay down one's life in protecting the nation. According to you, what does patriotism imply in everyday civil life? Explain with illustrations and justify your answer."],
      [2018, 10, "With regard to morality of actions, one view is that means are of paramount importance and the other view is that the ends justify the means. Which view do you think is more appropriate? Justify your answer."],
      [2015, 10, "What is meant by 'environmental ethics'? Why is it important to study? Discuss any one environmental issue from the viewpoint of environmental ethics."],
    ],
    Human_Values: [
      [2015, 10, "Social values are more important than economic values. Discuss the above statement with examples in the context of inclusive growth of a nation."],
      [2013, 10, "What do you understand by 'values' and 'ethics'? In what way is it important to be ethical along with being professionally competent?"],
    ],
    Attitude: [
      [2016, 10, "How could social influence and persuasion contribute to the success of Swachh Bharat Abhiyan?"],
      [2016, 15, "Our attitudes towards life, work, other people and society are generally shaped unconsciously by the family and the social surroundings in which we grow up. Some of these unconsciously acquired attitudes and values are often undesirable in the citizens of a modern democratic and egalitarian society. (a) Discuss such undesirable values prevalent in today's educated Indians. (b) How can such undesirable attitudes be changed and socio-ethical values considered necessary in public services be cultivated in the aspiring and serving civil servants?"],
    ],
    Aptitude_and_Foundational_Values: [
      [2014, 10, "What do you understand by the following terms in the context of public service? Integrity, Perseverance, Spirit of service, Commitment, Courage of conviction."],
      [2017, 10, "Impartiality and non-partisanship are considered as foundational values in civil services, especially in the present day socio-political context. Illustrate your answer with examples."],
    ],
    Emotional_Intelligence: [
      [2019, 10, "Emotional intelligence is the ability to make your emotions work for you instead of against you. Do you agree with this view? Discuss."],
      [2017, 10, "How will you apply emotional intelligence in administrative practices?"],
    ],
    Moral_Thinkers: [
      [2016, 10, "Analyse John Rawls's concept of social justice in the Indian context."],
      [2016, 10, "Discuss Gandhiji's concept of seven sins."],
      [2016, 10, "'Corruption causes misuse of government treasury, administrative inefficiency and obstruction in the path of national development.' Discuss Kautilya's views."],
    ],
    Public_Service_Ethics: [
      [2020, 10, "What are the basic principles of public life? Illustrate any three of these with suitable examples."],
      [2018, 10, "Explain the process of resolving ethical dilemmas in Public Administration."],
      [2017, 10, "Conflict of interest in the public sector arises when (a) official duties, (b) public interest, and (c) personal interest are taking priority one above the other. How can this conflict in administration be resolved? Describe with an example."],
    ],
    Probity_in_Governance: [
      [2018, 10, "Right to Information is not all about citizens' empowerment alone, it essentially redefines the concept of accountability. Discuss."],
      [2016, 10, "What do you understand by the terms 'governance', 'good governance' and 'ethical governance'?"],
      [2014, 10, "What do you understand by 'probity' in public life? What are the difficulties in practising it in the present times? How can these difficulties be overcome?"],
    ],
  },
};

/** Stable id: paper + domain + position, e.g. "GS2.Governance.1". Never reorder live rows; append. */
export const BANK: BankQuestion[] = (Object.keys(RAW) as BankPaper[]).flatMap((paper) =>
  Object.entries(RAW[paper]).flatMap(([domain, rows]) =>
    rows.map(([year, marks, text], i) => ({ id: `${paper}.${domain}.${i + 1}`, paper, domain, year, marks, text })),
  ),
);

export const BANK_BY_ID = new Map(BANK.map((q) => [q.id, q]));
