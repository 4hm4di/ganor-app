export type Bank = { code: string; name: string }

// Nigerian banks with the codes Paystack uses for settlement (GET /bank?country=nigeria).
// The fallback list: once PAYSTACK_SECRET_KEY is set, src/lib/paystack.ts loads Paystack's full list instead.
export const NG_BANKS: Bank[] = [
  { code: "044", name: "Access Bank" },
  { code: "063", name: "Access Bank (Diamond)" },
  { code: "035A", name: "ALAT by Wema" },
  { code: "565", name: "Carbon" },
  { code: "023", name: "Citibank Nigeria" },
  { code: "050", name: "Ecobank Nigeria" },
  { code: "51318", name: "FairMoney Microfinance Bank" },
  { code: "070", name: "Fidelity Bank" },
  { code: "011", name: "First Bank of Nigeria" },
  { code: "214", name: "First City Monument Bank (FCMB)" },
  { code: "00103", name: "Globus Bank" },
  { code: "058", name: "Guaranty Trust Bank (GTBank)" },
  { code: "030", name: "Heritage Bank" },
  { code: "301", name: "Jaiz Bank" },
  { code: "082", name: "Keystone Bank" },
  { code: "50211", name: "Kuda Bank" },
  { code: "303", name: "Lotus Bank" },
  { code: "50515", name: "Moniepoint Microfinance Bank" },
  { code: "999992", name: "OPay" },
  { code: "107", name: "Optimus Bank" },
  { code: "999991", name: "PalmPay" },
  { code: "104", name: "Parallex Bank" },
  { code: "076", name: "Polaris Bank" },
  { code: "105", name: "PremiumTrust Bank" },
  { code: "101", name: "Providus Bank" },
  { code: "106", name: "Signature Bank" },
  { code: "221", name: "Stanbic IBTC Bank" },
  { code: "068", name: "Standard Chartered Bank" },
  { code: "232", name: "Sterling Bank" },
  { code: "100", name: "SunTrust Bank" },
  { code: "302", name: "TAJ Bank" },
  { code: "102", name: "Titan Trust Bank" },
  { code: "032", name: "Union Bank of Nigeria" },
  { code: "033", name: "United Bank for Africa (UBA)" },
  { code: "215", name: "Unity Bank" },
  { code: "566", name: "VFD Microfinance Bank" },
  { code: "035", name: "Wema Bank" },
  { code: "057", name: "Zenith Bank" },
]
export const bankName = (code: string) => NG_BANKS.find((b) => b.code === code)?.name ?? null
// Shown first in the bank picker: where most hosts in Nigeria bank. Codes match Paystack's.
export const POPULAR_BANKS = ["999992", "50515", "999991", "50211", "058", "044", "057", "011", "033", "070", "214", "232", "035", "032", "221", "076", "301"]
export const maskAccount = (n: string) => (n.length === 10 ? `•••• ${n.slice(-4)}` : n)
