import type { Metadata } from "next";

import ForgotPasswordForm from "@/components/auth/ForgotPasswordForm";

export const metadata: Metadata = {
  title: "Forgot password | Product Stock Management",
  description: "Recover your inventory management account.",
};

export default function ForgotPasswordPage() {
  return <ForgotPasswordForm />;
}