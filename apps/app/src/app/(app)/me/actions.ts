"use server";

import { followKey, type FollowKey, memberUpdate } from "@workspace/shared";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getApi, signInAgainOn401 } from "@/lib/api";
import { typedValues } from "@/lib/typed-values";

export type ProfileState = {
  status: "idle" | "success" | "error";
  message?: string;
  errors?: Partial<Record<string, string[]>>;
  /** What was chosen, given back after an error so the form keeps it. */
  values?: Partial<Record<string, string>>;
};

export async function updateProfile(
  _prev: ProfileState,
  formData: FormData,
): Promise<ProfileState> {
  const parsed = memberUpdate.safeParse({
    name: String(formData.get("name") ?? ""),
    zip: String(formData.get("zip") ?? "").trim(),
    radiusMiles: Number(formData.get("radiusMiles") ?? 60),
    disciplines: formData.getAll("disciplines").map(String),
    weeklyDigest: formData.get("weeklyDigest") === "on",
    changeAlerts: formData.get("changeAlerts") === "on",
  });
  if (!parsed.success) {
    return {
      status: "error",
      message: "Please fix the highlighted fields.",
      errors: z.flattenError(parsed.error).fieldErrors,
      values: typedValues(formData),
    };
  }
  const api = await getApi();
  const { error, response } = await api.PATCH("/me", { body: parsed.data });
  signInAgainOn401(response, "/me");
  if (error) {
    return {
      status: "error",
      message: "Could not save. Try again.",
      values: typedValues(formData),
    };
  }
  revalidatePath("/me");
  return { status: "success", message: "Saved." };
}

export async function unfollow(key: FollowKey): Promise<void> {
  const parsed = followKey.safeParse(key);
  if (!parsed.success) return;
  const api = await getApi();
  const { response } = await api.DELETE("/me/follows/{target}/{id}", {
    params: { path: parsed.data },
  });
  signInAgainOn401(response, "/me");
  revalidatePath("/me");
}

export async function deleteAccount(formData: FormData): Promise<void> {
  // "Delete" counts too: phones capitalise the first letter.
  if (
    String(formData.get("confirm") ?? "")
      .trim()
      .toLowerCase() !== "delete"
  )
    return;
  const api = await getApi();
  const { response } = await api.DELETE("/me");
  signInAgainOn401(response, "/me");
  // Say it's gone only when it is.
  redirect(response.ok ? "/?account=deleted" : "/me?delete=failed");
}
