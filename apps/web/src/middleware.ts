import { clerkMiddleware } from "@clerk/nextjs/server";

const PUBLIC = /^\/(sign-in|sign-up)(\/|$)/;

/** Every page except sign-in and sign-up needs a signed-in user. */
export default clerkMiddleware(async (auth, req) => {
  if (!PUBLIC.test(req.nextUrl.pathname)) await auth.protect();
});

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
  ],
};
