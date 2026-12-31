"use client";
import { SignInButton, UserButton } from "@clerk/nextjs";
import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { useStoreUserEffect } from "./useStoreUserEffect";

export default function Home() {
  const { isLoading, isAuthenticated } = useStoreUserEffect();
  const me = useQuery(api.users.me);

  return (
    <main className="p-10 space-y-4">
      <h1 className="text-2xl font-bold">LendLoop</h1>
      {isLoading ? (
        <p>Loading…</p>
      ) : !isAuthenticated ? (
        <SignInButton mode="modal">
          <button className="rounded bg-black px-4 py-2 text-white">
            Sign in
          </button>
        </SignInButton>
      ) : (
        <div className="space-y-2">
          <p>
            ✅ Saved in Convex as <b>{me?.name}</b> ({me?.email})
          </p>
          <p>
            Role: <b>{me?.role}</b>
          </p>
          <UserButton />
        </div>
      )}
    </main>
  );
}
