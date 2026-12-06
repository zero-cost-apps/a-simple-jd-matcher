import { z } from "zod";

export const PROFILE_FILENAMES = [
  "personal.yaml",
  "experience.yaml",
  "skills.yaml",
  "education.yaml",
  "projects.yaml",
  "certifications.yaml",
  "preferences.yaml",
  "answers.yaml",
] as const;

export type ProfileFilename = (typeof PROFILE_FILENAMES)[number];

export type ProfileYamlMap = Record<ProfileFilename, string>;

export const PersonalSchema = z.object({
  full_name: z.string().default(""),
  email: z.string().default(""),
  phone: z.string().default(""),
  city: z.string().default(""),
  country: z.string().default(""),
  languages: z.array(z.string()).default([]),
  links: z
    .object({
      linkedin: z.string().default(""),
      github: z.string().default(""),
      portfolio: z.string().default(""),
      other: z.array(z.string()).default([]),
    })
    .default({ linkedin: "", github: "", portfolio: "", other: [] }),
});

export const ExperienceRoleSchema = z.object({
  company: z.string().default(""),
  title: z.string().default(""),
  start: z.string().default(""),
  end: z.string().default(""),
  location: z.string().default(""),
  summary_short: z.string().default(""),
  summary_medium: z.string().default(""),
  summary_long: z.string().default(""),
  achievements: z.array(z.string()).default([]),
  tech: z.array(z.string()).default([]),
});

export const ExperienceSchema = z.object({
  roles: z.array(ExperienceRoleSchema).default([]),
});

export const SkillItemSchema = z.object({
  name: z.string().default(""),
  years: z.number().nullable().default(null),
  level: z
    .enum(["beginner", "intermediate", "advanced", "expert", ""])
    .default(""),
  tier: z.enum(["core", "secondary", ""]).default(""),
});

export const SkillsSchema = z.object({
  skills: z.array(SkillItemSchema).default([]),
});

export const DegreeItemSchema = z.object({
  institution: z.string().default(""),
  degree: z.string().default(""),
  field: z.string().default(""),
  start_year: z.number().nullable().default(null),
  end_year: z.number().nullable().default(null),
  grade: z.string().default(""),
});

export const EducationSchema = z.object({
  degrees: z.array(DegreeItemSchema).default([]),
});

export const ProjectItemSchema = z.object({
  name: z.string().default(""),
  role: z.string().default(""),
  url: z.string().default(""),
  docs_url: z.string().default(""),
  summary: z.string().default(""),
  highlights: z.array(z.string()).default([]),
  tech: z.array(z.string()).default([]),
});

export const ProjectsSchema = z.object({
  projects: z.array(ProjectItemSchema).default([]),
});

export const CertificationItemSchema = z.object({
  name: z.string().default(""),
  issuer: z.string().default(""),
  date: z.string().default(""),
  credential_id: z.string().default(""),
  url: z.string().default(""),
});

export const CertificationsSchema = z.object({
  certifications: z.array(CertificationItemSchema).default([]),
});

export const PreferencesSchema = z.object({
  target: z
    .object({
      roles: z.array(z.string()).default([]),
      exclude_title_keywords: z.array(z.string()).default([]),
      seniority: z.array(z.string()).default([]),
      years_experience: z
        .object({
          min: z.number().nullable().default(null),
          max: z.number().nullable().default(null),
        })
        .default({ min: null, max: null }),
      job_types: z.array(z.string()).default([]),
    })
    .default({
      roles: [],
      exclude_title_keywords: [],
      seniority: [],
      years_experience: { min: null, max: null },
      job_types: [],
    }),
  locations: z
    .object({
      countries: z.array(z.string()).default([]),
      cities: z.array(z.string()).default([]),
      remote: z.string().default(""),
      open_to_relocation: z.boolean().nullable().default(null),
    })
    .default({
      countries: [],
      cities: [],
      remote: "",
      open_to_relocation: null,
    }),
  compensation: z
    .object({
      salary_floor: z.number().nullable().default(null),
      currency: z.string().default(""),
      period: z.string().default(""),
    })
    .default({
      salary_floor: null,
      currency: "",
      period: "",
    }),
  work_authorization: z
    .array(
      z.object({
        country: z.string().default(""),
        authorized: z.boolean().nullable().default(null),
        needs_sponsorship: z.boolean().nullable().default(null),
      })
    )
    .default([]),
  availability: z
    .object({
      notice_period_days: z.number().nullable().default(null),
    })
    .default({ notice_period_days: null }),
  blacklist: z
    .object({
      companies: z.array(z.string()).default([]),
      description_keywords: z.array(z.string()).default([]),
    })
    .default({ companies: [], description_keywords: [] }),
});

export const AnswerItemSchema = z.object({
  question: z.string().default(""),
  answer: z.string().default(""),
  tags: z.array(z.string()).default([]),
});

export const AnswersSchema = z.object({
  faq: z.array(AnswerItemSchema).default([]),
});

export const ProfileDataSchema = z.object({
  personal: PersonalSchema.default(() => PersonalSchema.parse({})),
  experience: ExperienceSchema.default(() => ExperienceSchema.parse({})),
  skills: SkillsSchema.default(() => SkillsSchema.parse({})),
  education: EducationSchema.default(() => EducationSchema.parse({})),
  projects: ProjectsSchema.default(() => ProjectsSchema.parse({})),
  certifications: CertificationsSchema.default(() =>
    CertificationsSchema.parse({})
  ),
  preferences: PreferencesSchema.default(() => PreferencesSchema.parse({})),
  answers: AnswersSchema.default(() => AnswersSchema.parse({})),
});

export type ProfileData = z.infer<typeof ProfileDataSchema>;
