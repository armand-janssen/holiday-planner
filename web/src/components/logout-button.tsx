"use client";

import { Text } from "@chakra-ui/react";
import { useState } from "react";
import { loadPage } from "../navigate.ts";
import { Button } from "./button.tsx";

/** Ends the session and goes to the login page; says so when the session could not be ended. */
export function LogoutButton({ label, errorMessage }: { label: string; errorMessage: string }) {
  const [failed, setFailed] = useState(false);

  async function logOut() {
    setFailed(false);
    // JSON, because the API refuses state-changing requests that are not.
    const ok = await fetch("/api/auth/logout", {
      method: "POST",
      headers: { "content-type": "application/json" },
    }).then(
      (response) => response.ok,
      () => false,
    );
    if (ok) loadPage("/login");
    else setFailed(true);
  }

  return (
    <>
      {failed && (
        <Text role="alert" color="fg.error" textStyle="sm">
          {errorMessage}
        </Text>
      )}
      <Button variant="outline" onClick={logOut}>
        {label}
      </Button>
    </>
  );
}
