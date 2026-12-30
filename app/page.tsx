"use client";
import { SignInButton, UserButton } from "@clerk/nextjs";
import { Authenticated, Unauthenticated } from "convex/react";

export default function Home() {
  return (
    <main className="p-10 space-y-4">
      <h1 className="text-2xl font-bold">LendLoop</h1>
      <Unauthenticated>
        <SignInButton mode="modal">
          <button className="rounded bg-black px-4 py-2 text-white">
            Sign in
          </button>
        </SignInButton>
      </Unauthenticated>
      <Authenticated>
        <p>✅ Signed in and Convex sees you</p>
        <UserButton />
      </Authenticated>
    </main>
  );
}
