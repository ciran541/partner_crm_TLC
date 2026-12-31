-- Three missing "What is…" articles (agreed 2026-12-30), added as DRAFTS: agents
-- don't see them until an admin checks and publishes them in Knowledge → Review.
-- Every figure comes from articles already checked. Adds rows only; changes none.
INSERT INTO public.knowledge_articles (title, content, tags, source, status, category)
SELECT v.title, v.content, v.tags, v.source, 'draft', 'General'
FROM (VALUES
    ('What is ABSD?',
     E'ABSD (Additional Buyer''s Stamp Duty) is paid on top of BSD when buying residential property. The rate depends on who is buying and how many homes they own:\n• Singapore Citizen: 0% on the first, 20% on the second, 30% on the third and beyond.\n• Permanent Resident: 5%, 30% and 35%.\n• Foreigner: 60% on any home. Company or other entity: 65%.\nJoint buyers pay the highest rate that applies to any of them, but some married couples can get relief. Some nationalities, such as US citizens, are treated like Singapore Citizens.',
     ARRAY['what is additional buyer''s stamp duty', 'all absd rates', 'absd meaning'],
     'https://www.iras.gov.sg/taxes/stamp-duty/for-property/buying-or-acquiring-property/additional-buyer%27s-stamp-duty-(absd)'),
    ('What is LTV?',
     E'LTV (Loan-to-Value) is the most a client can borrow, as a percentage of the property''s value. For a bank housing loan:\n• No existing housing loan: 75%, or 55%.\n• One: 45%, or 25%.\n• Two or more: 35%, or 15%.\nThe lower figure applies when the tenure is over 30 years (25 for HDB) or runs past age 65. Income limits (TDSR, and MSR for HDB and new ECs) can bring the loan down further.',
     ARRAY['what is loan to value', 'ltv meaning', 'all ltv limits'],
     'https://www.mas.gov.sg/regulation/explainers/new-housing-loans/loan-tenure-and-loan-to-value-limits'),
    ('What is the Home Protection Scheme (HPS)?',
     'HPS is CPF''s mortgage insurance for HDB flats. If there is a claim, it pays the outstanding loan, up to the insured sum, directly to HDB or the bank. It is required when CPF is used to pay the monthly instalments. Cover lasts until age 65 or until the loan is paid off, whichever is earlier, and the yearly premium comes from the OA. It does not cover private property.',
     ARRAY['hps meaning', 'hdb mortgage insurance'],
     'https://www.cpf.gov.sg/member/home-ownership/protecting-against-losing-your-home')
) AS v(title, content, tags, source)
WHERE NOT EXISTS (SELECT 1 FROM public.knowledge_articles a WHERE lower(a.title) = lower(v.title));
