import type { Lookups } from "@/lib/db/queries/taxonomy";

/** Lead form state: shared by server pages (initial values) and the client form. */
export interface LeadFormValues {
  fullName: string;
  phone: string;
  altPhone: string;
  email: string;
  city: string;
  state: string;
  centreId: string;
  classId: string;
  programId: string;
  schoolName: string;
  board: string;
  medium: string;
  marksPercentage: string;
  parentName: string;
  parentPhone: string;
  sourceId: string;
  priority: "hot" | "warm" | "cold";
  assignTo: string;
  remarks: string;
}

export function emptyLeadValues(lookups: Lookups): LeadFormValues {
  return {
    fullName: "",
    phone: "",
    altPhone: "",
    email: "",
    city: "",
    state: "",
    centreId: lookups.centres.length === 1 ? lookups.centres[0].id : "",
    classId: "",
    programId: "",
    schoolName: "",
    board: "",
    medium: "",
    marksPercentage: "",
    parentName: "",
    parentPhone: "",
    sourceId: lookups.sources.find((s) => s.code === "walk_in")?.id ?? lookups.sources[0]?.id ?? "",
    priority: "warm",
    assignTo: "auto",
    remarks: "",
  };
}
