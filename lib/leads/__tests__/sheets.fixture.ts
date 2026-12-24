/** Headings of TLC's own lead sheets (given 2026-12-24) with made-up rows. No client data. */
export const SHEETS: Record<string, { headers: string[]; row: (string | number | null)[] }> = {
    'Meta leads': {
        headers: ['Enquiry Date', 'EnquiryTime', 'Ad Name', 'AdSet Name', 'Status', 'Column F', 'NAME', 'EMAIL', 'PHONE', 'SERVICE REQUIRED', 'PROPERTY TYPE', 'PROPERTY PRICE', 'PROPERTY STATUS', 'PURCHASE STATUS', 'Loan Amount', 'CURRENT BANK', 'REMARKS'],
        row: ['2025-03-05', '14:20:00', 'Refi A', 'SG 30-50', 'Called', null, 'Test One', 'one@example.com', 'p:+6591110001', 'Refinancing', 'HDB', 600000, 'Completed', 'Owner', 400000, 'DBS', 'Call after 6'],
    },
    'Super form': {
        headers: ['Status', 'timestamp', 'loanType', 'propertyType', 'name', 'email', 'contactNumber', 'stagePurchase', 'rateType', 'loanAmount', 'propertySold', 'existingLoanAmount', 'originalLender', 'lockInPeriod', 'currentFinancer', 'owner1Share', 'owner2Share', 'owner1Cpf', 'owner2Cpf', 'propertyPrice', 'fullyPaid', 'currentBank', 'totalCpfUsage', 'planToSell'],
        row: ['New', '2025-03-05T06:20:00.000Z', 'Refinancing', 'Condo', 'Test Two', 'two@example.com', '91110002', null, 'Fixed', null, null, 500000, 'OCBC', '2 years', null, 50, 50, 100000, 80000, 1200000, 'No', 'UOB', 180000, 'No'],
    },
    'Loan eligibility calculator': {
        headers: ['Timestamp', 'Name', 'Email', 'Mobile', 'Structure Type', 'Target Price', 'Loan Eligibility', 'Loan Tenure', 'Monthly Installment', 'Min Cash Downpayment', 'Balance Downpayment', 'Property Type', 'Borrower Count', 'Borrower 1 Residency', 'Borrower 1 Age', 'Borrower 1 Employment', 'Borrower 1 Salary', 'Borrower 1 Bonus', 'Borrower 1 Commitments', 'Borrower 2 Residency', 'Borrower 2 Age', 'Borrower 2 Employment', 'Borrower 2 Salary', 'Borrower 2 Bonus', 'Borrower 2 Commitments', 'Source'],
        row: ['2025-03-05 14:20:00', 'Test Three', 'three@example.com', 91110003, 'Single', 1500000, 1100000, 28, 4800, 75000, 300000, 'Condo', 1, 'Singaporean', 35, 'Employed', 9000, 20000, 500, null, null, null, null, null, null, 'Website'],
    },
    'Decoupling calculator': {
        headers: ['Status', 'Timestamp', 'Name', 'Email', 'Mobile', 'Property Valuation', 'Outstanding Loan', 'Years Since Purchase', 'Buyer Share', 'Seller Share', 'Residency', 'Buyer Age', 'CPF Usage', 'Buyer CPF Usage', 'Buyer CPF OA Balance', 'Interest Rate', 'PDF Report Link', 'Email Sent', 'Source'],
        row: ['Not interested', '05/03/2025 14:20:00', 'Test Four', 'four@example.com', '+65 9111 0004', 1500000, 600000, 6, 50, 50, 'Singaporean', 41, 200000, 100000, 50000, 2.6, 'https://example.com/r4.pdf', 'Yes', 'Website'],
    },
    'BUC calculator': {
        headers: ['Status', 'Timestamp', 'Name', 'Email', 'Mobile', 'PDF Report Link'],
        row: [null, '25/03/2025 2:20:00 PM', 'Test Five', 'five@example.com', '91110005', 'https://example.com/r5.pdf'],
    },
    'Equity loan calculator': {
        headers: ['Timestamp', 'Name', 'Email', 'Mobile', 'Average Age', 'Property Value', 'CPF Used', 'Years Since Purchase', 'Outstanding Home Loan', 'Outstanding Term Loan', 'Additional Term Loan', 'Home Loan Tenure', 'Term Loan Tenure', 'Interest Rate', 'Eligible Loan Amount', 'Home Loan Monthly Instalment', 'Term Loan Monthly Instalment', 'PDF Report Link', 'Email Sent'],
        row: ['2025-03-05 14:20:00', 'Test Six', 'six@example.com', '91110006', 45, 2000000, 300000, 8, 700000, 100000, 250000, 20, 15, 2.8, 450000, 3800, 1700, 'https://example.com/r6.pdf', 'Yes'],
    },
    'Get in touch form': {
        headers: ['Timestamp', 'First Name', 'Last Name', 'Contact Number', 'Email', 'Purpose of Enquiry', 'Message', 'Terms Accepted'],
        row: ['2025-03-05 14:20:00', 'Test', 'Seven', '91110007', 'seven@example.com', 'Refinancing', 'Please call', 'Yes'],
    },
}
