import { OrganizationList } from "@clerk/nextjs";
import { AuthFrame } from "../(auth)/auth-frame";

/** People work inside an organisation (the studio). Pick one or create one. */
export default function SelectOrgPage() {
  return (
    <AuthFrame>
      <OrganizationList
        hidePersonal
        afterSelectOrganizationUrl="/home"
        afterCreateOrganizationUrl="/home"
      />
    </AuthFrame>
  );
}
