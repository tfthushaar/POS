import type { RegionCode, Settings } from "./types";

export type RegionSettings = Pick<
  Settings,
  | "currency"
  | "locale"
  | "taxLabel"
  | "taxIdLabel"
  | "taxInclusive"
  | "taxRate"
  | "takeawayTaxRate"
  | "taxSplit"
  | "serviceRate"
  | "serviceDefaultOn"
  | "serviceTaxable"
  | "serviceLabel"
  | "tipsEnabled"
  | "tipPresets"
  | "roundingUnit"
  | "paymentMethods"
>;

export interface Region {
  code: Exclude<RegionCode, "custom">;
  name: string;
  settings: RegionSettings;
  /** Tax overrides by kitchen station, e.g. drinks at the standard rate where food is reduced. */
  stationRates?: Record<string, [number, number]>;
  notes: string[];
  /** The receipt message a new restaurant starts with. */
  footer: string;
}

export const REGIONS: Region[] = [
  {
    code: "GB",
    footer: "Thank you. Service charge is optional and goes to the team in full.",
    name: "United Kingdom",
    settings: {
      currency: "GBP",
      locale: "en-GB",
      taxLabel: "VAT",
      taxIdLabel: "VAT no.",
      taxInclusive: true,
      taxRate: 20,
      takeawayTaxRate: null,
      taxSplit: null,
      serviceRate: 12.5,
      serviceDefaultOn: true,
      serviceTaxable: false,
      serviceLabel: "Discretionary service",
      tipsEnabled: true,
      tipPresets: [10, 12.5, 15],
      roundingUnit: 0,
      paymentMethods: ["card", "cash", "other"],
    },
    notes: [
      "Menu prices include 20% VAT.",
      "A service charge must be optional. A genuinely discretionary charge is outside the scope of VAT.",
      "Employment (Allocation of Tips) Act 2023: all tips and service charge go to staff, with a written policy and records kept for 3 years.",
      "Cold takeaway food is often zero-rated. Set a takeaway rate of 0 on those categories.",
      "Food businesses must give information on the 14 allergens.",
    ],
  },
  {
    code: "IN",
    footer: "Thank you for your visit.",
    name: "India",
    settings: {
      currency: "INR",
      locale: "en-IN",
      taxLabel: "GST",
      taxIdLabel: "GSTIN",
      taxInclusive: false,
      taxRate: 5,
      takeawayTaxRate: null,
      taxSplit: [
        { label: "CGST", share: 1 },
        { label: "SGST", share: 1 },
      ],
      serviceRate: 0,
      serviceDefaultOn: false,
      serviceTaxable: true,
      serviceLabel: "Service charge (optional)",
      tipsEnabled: false,
      tipPresets: [5, 10],
      roundingUnit: 100,
      paymentMethods: ["upi", "cash", "card", "other"],
    },
    notes: [
      "Most restaurants charge 5% GST on top of menu prices, shown as CGST and SGST.",
      "A service charge cannot be added by default (CCPA guidelines 2022, upheld by the Delhi High Court in 2025).",
      "Bills are rounded to the nearest rupee.",
      "Set a UPI ID to show a payment QR code at the till.",
    ],
  },
  {
    code: "US",
    footer: "Thank you for dining with us.",
    name: "United States",
    settings: {
      currency: "USD",
      locale: "en-US",
      taxLabel: "Sales tax",
      taxIdLabel: "Tax ID",
      taxInclusive: false,
      taxRate: 8.875,
      takeawayTaxRate: null,
      taxSplit: null,
      serviceRate: 0,
      serviceDefaultOn: false,
      serviceTaxable: true,
      serviceLabel: "Service charge",
      tipsEnabled: true,
      tipPresets: [18, 20, 22],
      roundingUnit: 0,
      paymentMethods: ["card", "cash", "other"],
    },
    notes: [
      "Sales tax is added at checkout. The rate depends on the city and state; 8.875% is New York City.",
      "Tips are expected, usually 18 to 22%.",
    ],
  },
  {
    code: "DE",
    footer: "Thank you for your visit.",
    name: "Germany",
    settings: {
      currency: "EUR",
      locale: "de-DE",
      taxLabel: "MwSt.",
      taxIdLabel: "USt-IdNr.",
      taxInclusive: true,
      taxRate: 7,
      takeawayTaxRate: 7,
      taxSplit: null,
      serviceRate: 0,
      serviceDefaultOn: false,
      serviceTaxable: true,
      serviceLabel: "Service",
      tipsEnabled: true,
      tipPresets: [5, 10],
      roundingUnit: 0,
      paymentMethods: ["card", "cash", "other"],
    },
    stationRates: { Bar: [19, 19] },
    notes: [
      "Since 1 January 2026 restaurant food is taxed at 7% and drinks at 19%.",
      "Cash registers must sign every transaction with a certified security device (TSE, KassenSichV). This prototype does not.",
    ],
  },
  {
    code: "AE",
    footer: "Thank you for your visit.",
    name: "United Arab Emirates",
    settings: {
      currency: "AED",
      locale: "en-AE",
      taxLabel: "VAT",
      taxIdLabel: "TRN",
      taxInclusive: true,
      taxRate: 5,
      takeawayTaxRate: null,
      taxSplit: null,
      serviceRate: 0,
      serviceDefaultOn: false,
      serviceTaxable: true,
      serviceLabel: "Service charge",
      tipsEnabled: true,
      tipPresets: [10, 15],
      roundingUnit: 0,
      paymentMethods: ["card", "cash", "other"],
    },
    notes: ["Prices shown to guests must include 5% VAT."],
  },
  {
    code: "SG",
    footer: "Thank you for your visit.",
    name: "Singapore",
    settings: {
      currency: "SGD",
      locale: "en-SG",
      taxLabel: "GST",
      taxIdLabel: "GST reg. no.",
      taxInclusive: false,
      taxRate: 9,
      takeawayTaxRate: null,
      taxSplit: null,
      serviceRate: 10,
      serviceDefaultOn: true,
      serviceTaxable: true,
      serviceLabel: "Service charge",
      tipsEnabled: false,
      tipPresets: [],
      roundingUnit: 0,
      paymentMethods: ["card", "cash", "other"],
    },
    notes: [
      "Menus marked ++ add a 10% service charge, then 9% GST on the food and the service charge.",
    ],
  },
  {
    code: "JP",
    footer: "Thank you for your visit.",
    name: "Japan",
    settings: {
      currency: "JPY",
      locale: "ja-JP",
      taxLabel: "Consumption tax",
      taxIdLabel: "Registration no.",
      taxInclusive: true,
      taxRate: 10,
      takeawayTaxRate: 8,
      taxSplit: null,
      serviceRate: 0,
      serviceDefaultOn: false,
      serviceTaxable: true,
      serviceLabel: "Service charge",
      tipsEnabled: false,
      tipPresets: [],
      roundingUnit: 0,
      paymentMethods: ["cash", "card", "other"],
    },
    stationRates: { Bar: [10, 10] },
    notes: [
      "Eat-in is taxed at 10% and takeaway at 8%. Alcohol stays at 10%.",
      "Prices shown to guests must include tax. Tipping is not customary.",
    ],
  },
  {
    code: "AU",
    footer: "Thank you for your visit.",
    name: "Australia",
    settings: {
      currency: "AUD",
      locale: "en-AU",
      taxLabel: "GST",
      taxIdLabel: "ABN",
      taxInclusive: true,
      taxRate: 10,
      takeawayTaxRate: null,
      taxSplit: null,
      serviceRate: 0,
      serviceDefaultOn: false,
      serviceTaxable: true,
      serviceLabel: "Surcharge",
      tipsEnabled: false,
      tipPresets: [10],
      roundingUnit: 0,
      paymentMethods: ["card", "cash", "other"],
    },
    notes: ["Menu prices must include 10% GST."],
  },
];

export function regionByCode(code: RegionCode): Region | undefined {
  return REGIONS.find((r) => r.code === code);
}
