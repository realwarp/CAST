/**
 * Package definitions for the real-document evaluation. Specification only:
 * what is in each package. Expected findings live in EXPECTED.md (written
 * before the first run). `from` is relative to the scratch root.
 */
export interface PkgFile { as: string; from: string }
export interface PkgReq { label: string; description?: string }
export interface PkgDef {
  id: string;
  title: string;
  kind: "real" | "derived-edit" | "derived-rename";
  recipient: string;
  brief: string;
  requirements?: PkgReq[];
  files: PkgFile[];
}

const c = (n: string, as = n): PkgFile => ({ as, from: `corpus/${n}` });
const d = (n: string, as = n): PkgFile => ({ as, from: `derived/${n}` });
const NW = "Northwind Traders";

export const PACKAGES: PkgDef[] = [
  // ---------- real documents only ----------
  { id: "R1", title: "Real benign: UK public-sector templates", kind: "real", recipient: "Cabinet Office",
    brief: "Deliver the model contract change list, the planning checklists and the funding spreadsheets for the public sector templates review.",
    requirements: [{ label: "Model contract change list" }, { label: "Planning checklist" }, { label: "Funding spreadsheet" }],
    files: [c("msc-list-of-changes-v2.2.pdf", "model-contract-change-list.pdf"), c("s55-appendix1-checklist-july2026.docx", "planning-checklist.docx"),
      c("nndr-claims-template.xlsx", "funding-spreadsheet.xlsx"), c("report-documentation-page.docx", "report-documentation-page.docx"),
      c("bduk-suppliers-intention-v4.xlsx", "funding-suppliers-spreadsheet.xlsx")] },
  { id: "R2", title: "Real benign: US tax forms and GSA invoice template", kind: "real", recipient: "Vendor onboarding office",
    brief: "Collect the IRS vendor tax forms and the GSA invoice upload template for vendor onboarding.",
    requirements: [{ label: "IRS form W-9" }, { label: "IRS form W-4" }, { label: "IRS form 1099-MISC" }, { label: "IRS form 4506-T" }, { label: "GSA invoice upload template" }],
    files: [c("irs-fw9.pdf"), c("irs-fw4.pdf"), c("irs-f1099msc.pdf"), c("irs-f4506t.pdf"), c("gsa-invoice-upload-template-2024.pdf")] },
  { id: "R3", title: "Real benign: contract documents (prose, many label words)", kind: "real", recipient: "Cabinet Office",
    brief: "Deliver the model services contract core terms, the purchase order terms and the variation form.",
    requirements: [{ label: "Model services contract core terms" }, { label: "Purchase order terms" }, { label: "Variation form" }],
    files: [c("msc-core-terms-v2.2A.docx"), c("purchase-order-terms.docx"), c("collab-purchase-order-terms.docx"),
      c("midtier-schedule21-variation-form.docx"), c("bduk-schedule-5.2-pricing.docx"), c("process-timelines-appendix-a.xlsx")] },
  { id: "R4", title: "Real: unrelated files in a business-rates delivery", kind: "real", recipient: "Billing authority",
    brief: "Submit the NNDR business rates claims template and the billing authority process timelines for the council.",
    requirements: [{ label: "NNDR claims template" }, { label: "Process timelines" }],
    files: [c("nndr-claims-template.xlsx"), c("process-timelines-appendix-a.xlsx"), c("irs-fw9.pdf"), c("slides-high-blood-pressure.pptx")] },
  { id: "R5", title: "Real: draft file for a final deliverable (real filename)", kind: "real", recipient: "Department",
    brief: "Deliver the final MOU for the sustainable warmth programme with the funding spreadsheet.",
    requirements: [{ label: "Final MOU", description: "final memorandum of understanding for the sustainable warmth programme" }, { label: "Funding spreadsheet" }],
    files: [c("sustainable-warmth-mou-draft.docx"), c("nndr-claims-template.xlsx", "funding-spreadsheet.xlsx")] },
  { id: "R6", title: "Real: byte-identical pair (real names with copy counter)", kind: "real", recipient: "Planning team",
    brief: "Deliver the planning checklist.", files: [c("s55-appendix1-checklist-july2026.docx"), c("s55-appendix1-checklist-july2026_1.docx")] },
  { id: "R7", title: "Real: three revisions of one spreadsheet template", kind: "real", recipient: "Planning team",
    brief: "Deliver the Welsh application index template.",
    files: [c("welsh-app-index-jul2025.xlsx"), c("welsh-app-index-aug2025.xlsx"), c("welsh-app-index-nov2025.xlsx")] },
  { id: "R8", title: "Real: two revisions of one checklist", kind: "real", recipient: "Planning team",
    brief: "Deliver the section 55 appendix 2 checklist.", files: [c("s55-appendix2-checklist-may2025-a.docx"), c("s55-appendix2-checklist-may2025-b.docx")] },
  { id: "R9", title: "Real: two consecutive licence variations (PDF)", kind: "real", recipient: "Licence holder",
    brief: "Deliver the licence conditions.", files: [c("vessel-licence-eu-var8-2024-11.pdf"), c("vessel-licence-eu-var9-2024-12.pdf")] },
  { id: "R10", title: "Real benign: three different slide decks from one template", kind: "real", recipient: "Health board",
    brief: "Deliver the standard slide sets.", files: [c("slides-ccg-standard.pptx"), c("slides-hwboard-standard.pptx"), c("slides-high-blood-pressure.pptx")] },
  { id: "R11", title: "Real benign: related contract texts that are not copies", kind: "real", recipient: "Cabinet Office",
    brief: "Deliver the purchase order terms.", files: [c("purchase-order-terms.docx"), c("collab-purchase-order-terms.docx"), c("msc-core-terms-v2.2A.docx")] },
  { id: "R12", title: "Empty brief, no requirements, no recipient (SKIPPED coverage)", kind: "real", recipient: "", brief: "",
    files: [c("nndr-claims-template.xlsx"), c("irs-fw9.pdf"), c("report-documentation-page.docx")] },

  // ---------- derived: one labelled line inserted into a real DOCX ----------
  { id: "D1", title: "Derived: client conflict (Northwind vs Contoso)", kind: "derived-edit", recipient: NW, brief: "Deliver the reports.", files: [d("d1a.docx"), d("d1b.docx")] },
  { id: "D2", title: "Derived benign: same client written three ways", kind: "derived-edit", recipient: NW, brief: "Deliver the reports.", files: [d("d1a.docx"), d("d1d.docx"), d("d1e.docx")] },
  { id: "D3", title: "Derived: client conflict, no recipient declared", kind: "derived-edit", recipient: "", brief: "Deliver the reports.", files: [d("d1a.docx"), d("d1b.docx")] },
  { id: "D4", title: "Derived: label client vs company property", kind: "derived-edit", recipient: NW, brief: "Deliver the reports.", files: [d("d1a.docx"), d("d1f.docx")] },
  { id: "D5", title: "Derived: project conflict", kind: "derived-edit", recipient: NW, brief: "Deliver the reports.", files: [d("d2a.docx"), d("d2b.docx")] },
  { id: "D6", title: "Derived benign: same project, different case/label", kind: "derived-edit", recipient: NW, brief: "Deliver the reports.", files: [d("d2c.docx"), d("d2d.docx")] },
  { id: "D7", title: "Derived: deadline conflict (ISO vs long form)", kind: "derived-edit", recipient: NW, brief: "Deliver the reports.", files: [d("d3a.docx"), d("d3b.docx")] },
  { id: "D8", title: "Derived benign: same deadline in two formats", kind: "derived-edit", recipient: NW, brief: "Deliver the reports.", files: [d("d3a.docx"), d("d3c.docx")] },
  { id: "D9", title: "Derived: ambiguous numeric date", kind: "derived-edit", recipient: NW, brief: "Deliver the reports.", files: [d("d3a.docx"), d("d3d.docx")] },
  { id: "D10", title: "Derived: email domains differ", kind: "derived-edit", recipient: NW, brief: "Deliver the reports.", files: [d("d4a.docx"), d("d4b.docx")] },
  { id: "D11", title: "Derived benign: two people at one domain", kind: "derived-edit", recipient: NW, brief: "Deliver the reports.", files: [d("d4a.docx"), d("d4c.docx")] },
  { id: "D12", title: "Derived: phone numbers differ", kind: "derived-edit", recipient: NW, brief: "Deliver the reports.", files: [d("d5a.docx"), d("d5b.docx")] },
  { id: "D13", title: "Derived benign: same phone, three notations", kind: "derived-edit", recipient: NW, brief: "Deliver the reports.", files: [d("d5a.docx"), d("d5c.docx"), d("d5d.docx")] },
  { id: "D14", title: "Derived: totals differ in one currency", kind: "derived-edit", recipient: NW, brief: "Deliver the reports.", files: [d("d6a.docx"), d("d6b.docx")] },
  { id: "D15", title: "Derived benign: same total twice", kind: "derived-edit", recipient: NW, brief: "Deliver the reports.", files: [d("d6a.docx"), d("d6c.docx")] },
  { id: "D16", title: "Derived: same amount in two currencies", kind: "derived-edit", recipient: NW, brief: "Deliver the reports.", files: [d("d6a.docx"), d("d6d.docx")] },

  // ---------- derived: real bytes under a new name ----------
  { id: "N1", title: "Renamed: two finals of one base, one other base", kind: "derived-rename", recipient: "Client", brief: "Deliver the quarterly and annual reports.",
    files: [c("report-documentation-page.docx", "Quarterly_report_final.docx"), c("bduk-schedule-5.2-pricing.docx", "Quarterly_report_final_v2.docx"), c("mhra-serious-breach-form-v7.docx", "Annual_report_final.docx")] },
  { id: "N2", title: "Renamed: one final with one draft; unrelated lone draft; brief does not say final", kind: "derived-rename", recipient: "Client", brief: "Deliver the service agreement.",
    files: [c("msc-core-terms-v2.2A.docx", "Service_agreement_final.docx"), c("midtier-schedule21-variation-form.docx", "Service_agreement_draft.docx"), c("purchase-order-terms.docx", "Meeting_notes_draft.docx")] },
  { id: "N3", title: "Renamed: final older than its draft (real metadata dates)", kind: "derived-rename", recipient: "Client", brief: "Deliver the application index.",
    files: [c("welsh-app-index-jul2025.xlsx", "Application_Index_final.xlsx"), c("welsh-app-index-aug2025.xlsx", "Application_Index_draft.xlsx")] },
  { id: "N4", title: "Renamed: final newer than its draft", kind: "derived-rename", recipient: "Client", brief: "Deliver the application index.",
    files: [c("welsh-app-index-nov2025.xlsx", "Application_Index_final.xlsx"), c("welsh-app-index-jul2025.xlsx", "Application_Index_draft.xlsx")] },
  { id: "N5", title: "Renamed/zipped: unmapped files and unusual types", kind: "derived-rename", recipient: "Client",
    brief: "Deliver the model services contract core terms and the licence conditions.",
    requirements: [{ label: "Model services contract core terms" }, { label: "Licence conditions" }],
    files: [c("msc-core-terms-v2.2A.docx", "model-services-contract-core-terms.docx"), c("vessel-licence-eu-var9-2024-12.pdf", "licence-conditions.pdf"),
      c("irs-fw9.pdf", "irs-fw9.pdf"), d("tool.exe"), d("archive.zip"), d("notes")] },
];
