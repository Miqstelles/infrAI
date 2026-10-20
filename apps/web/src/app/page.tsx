import { Suspense } from "react";
import { HomeScreen } from "../components/home/home-screen";
import { FullScreenStatus } from "../components/ui/full-screen-status";

export default function HomePage() {
  return (
    <Suspense fallback={<FullScreenStatus />}>
      <HomeScreen />
    </Suspense>
  );
}
