import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Layout } from "@/components/Layout";
import { useNetoStream } from "@/lib/api";
import { ClaimPage } from "@/pages/ClaimPage";
import { Developers } from "@/pages/Developers";
import { DispatchBoard } from "@/pages/DispatchBoard";
import { Documents } from "@/pages/Documents";
import { Money } from "@/pages/Money";
import { Passport } from "@/pages/Passport";
import { Home } from "@/pages/Home";
import { LiveConsole } from "@/pages/LiveConsole";
import { LoadRoleView } from "@/pages/LoadRoleView";
import { Receipts } from "@/pages/Receipts";
import { Treasury } from "@/pages/Treasury";
import NotFound from "@/pages/NotFound";
import { SecurityProof } from "@/pages/SecurityProof";

export default function App() {
  const { snapshot, setSnapshot, connected, error, refresh } = useNetoStream();

  return (
    <BrowserRouter>
      <Layout snapshot={snapshot} connected={connected} apiError={error} onRetry={refresh}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route
            path="/dispatch"
            element={<DispatchBoard snapshot={snapshot} onSnapshot={setSnapshot} />}
          />
          <Route
            path="/live"
            element={
              <LiveConsole
                snapshot={snapshot}
                onSnapshot={setSnapshot}
                apiError={error}
                onRetry={refresh}
              />
            }
          />
          <Route
            path="/loads/:id"
            element={<LoadRoleView snapshot={snapshot} onSnapshot={setSnapshot} />}
          />
          <Route
            path="/treasury"
            element={<Treasury snapshot={snapshot} onSnapshot={setSnapshot} />}
          />
          <Route path="/receipts" element={<Receipts snapshot={snapshot} />} />
          <Route path="/docs/:id" element={<Documents snapshot={snapshot} />} />
          <Route path="/money" element={<Money snapshot={snapshot} />} />
          <Route path="/passport/:dot" element={<Passport snapshot={snapshot} />} />
          <Route path="/developers" element={<Developers />} />
          <Route path="/security" element={<SecurityProof snapshot={snapshot} onSnapshot={setSnapshot} />} />
          <Route path="*" element={<NotFound />} />
          <Route
            path="/claim/:id"
            element={<ClaimPage snapshot={snapshot} onSnapshot={setSnapshot} />}
          />
        </Routes>
      </Layout>
    </BrowserRouter>
  );
}
