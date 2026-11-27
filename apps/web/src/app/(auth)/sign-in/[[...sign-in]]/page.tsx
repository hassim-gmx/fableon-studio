import { SignIn } from "@clerk/nextjs";
import { AuthFrame } from "../../auth-frame";

export default function SignInPage() {
  return (
    <AuthFrame>
      <SignIn fallbackRedirectUrl="/home" />
    </AuthFrame>
  );
}
