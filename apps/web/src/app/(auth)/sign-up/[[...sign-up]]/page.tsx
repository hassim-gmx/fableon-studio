import { SignUp } from "@clerk/nextjs";
import { AuthFrame } from "../../auth-frame";

export default function SignUpPage() {
  return (
    <AuthFrame>
      <SignUp fallbackRedirectUrl="/select-org" />
    </AuthFrame>
  );
}
