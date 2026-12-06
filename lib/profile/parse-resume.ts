import { extractText } from "unpdf";

const MAX_RESUME_BYTES = 5 * 1024 * 1024; // 5 MB

function cleanExtractedResumeText(raw: string): string {
  return raw
    .replace(/\u0000/g, "")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function parseResumeBuffer(
  buffer: Buffer,
  filename: string,
  mimeType = ""
): Promise<{ text: string; format: "pdf" | "text" }> {
  if (buffer.byteLength === 0) {
    throw new Error("The uploaded resume file is empty.");
  }
  if (buffer.byteLength > MAX_RESUME_BYTES) {
    throw new Error("Resume file is too large (maximum 5 MB).");
  }

  const lowerName = filename.toLowerCase();
  const lowerMime = mimeType.toLowerCase();

  const isPdf =
    lowerName.endsWith(".pdf") || lowerMime.includes("application/pdf");
  const isText =
    lowerName.endsWith(".txt") ||
    lowerName.endsWith(".md") ||
    lowerName.endsWith(".markdown") ||
    lowerMime.startsWith("text/");

  if (!isPdf && !isText) {
    throw new Error(
      "Unsupported resume file type. Please upload a PDF (.pdf), Markdown (.md), or plain text (.txt) resume."
    );
  }

  if (isPdf) {
    const result = await extractText(new Uint8Array(buffer), {
      mergePages: true,
    });
    const text = cleanExtractedResumeText(
      Array.isArray(result.text) ? result.text.join("\n\n") : result.text
    );
    if (!text) {
      throw new Error(
        "Could not extract readable text from that PDF. If it is a scanned image PDF, please upload a text-based PDF or .txt/.md resume."
      );
    }
    return { text, format: "pdf" };
  }

  const text = cleanExtractedResumeText(buffer.toString("utf-8"));
  if (!text) {
    throw new Error("The uploaded text resume contained no readable content.");
  }
  return { text, format: "text" };
}
