/**
import { supabase } from "@/lib/supabaseClient";

export default async function Home() {
  const { data, error } = await supabase
    .schema("lockhub")
    .from("Operations")
    .select("id")
    .limit(1);

  if (error) {
    return <pre>Error: {JSON.stringify(error, null, 2)}</pre>;
  }

  return (
    <main className="p-6">
      <h1 className="text-2xl font-bold">Supabase Connected ✅</h1>
      <p>Fetched rows: {data.length}</p>
    </main>
  );
}
**/

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import Image from "next/image";

export default async function Home() {
  return (
    <main className="p-6">
      <h1 className="text-2xl font-bold">TEST APP</h1>
      <Card className="w-full max-w-sm relative">
        <CardContent>
        </CardContent>
      </Card>
    </main>
  );
}
