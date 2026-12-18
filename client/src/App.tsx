import { BrowserRouter, Navigate, Route, Routes, useParams } from "react-router-dom";
import { Layout } from "@/components/Layout";
import { useNetoStream } from "@/lib/api";
import { ClaimPage } from "@/pages/ClaimPage";
import { CarrierPage } from "@/pages/CarrierPage";
import { DockPage } from "@/pages/DockPage";
import { ImportLoads } from "@/pages/ImportLoads";
import { Integrations } from "@/pages/Integrations";
import { MyLoads } from "@/pages/MyLoads";
import { DispatchBoard } from "@/pages/DispatchBoard";
import { Documents } from "@/pages/Documents";
import { Money } from "@/pages/Money";
import { Passport } from "@/pages/Passport";
import { Home } from "@/pages/Home";
import { LiveConsole } from "@/pages/LiveConsole";
import { Receipts } from "@/pages/Receipts";
import { Treasury } from "@/pages/Treasury";
import NotFound from "@/pages/NotFound";
import { TrustProof } from "@/pages/TrustProof";
import { TryPage } from "@/pages/TryPage";

function LoadRedirect() {
  const { id = "" } = useParams();
  return <Navigate to={`/live?load=${encodeURIComponent(id)}`} replace />;
}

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
          <Route path="/try" element={<TryPage snapshot={snapshot} onSnapshot={setSnapshot} />} />
          <Route path="/my-loads" element={<MyLoads snapshot={snapshot} />} />
          <Route path="/import" element={<ImportLoads snapshot={snapshot} onSnapshot={setSnapshot} />} />
          <Route path="/loads/:id" element={<LoadRedirect />} />
          <Route
            path="/carrier/:id"
            element={<CarrierPage snapshot={snapshot} onSnapshot={setSnapshot} />}
          />
          <Route
            path="/dock/:id"
            element={<DockPage snapshot={snapshot} onSnapshot={setSnapshot} />}
          />
          <Route
            path="/treasury"
            element={<Treasury snapshot={snapshot} onSnapshot={setSnapshot} />}
          />
          <Route path="/receipts" element={<Receipts snapshot={snapshot} />} />
          <Route path="/docs/:id" element={<Documents snapshot={snapshot} />} />
          <Route path="/money" element={<Money snapshot={snapshot} />} />
          <Route path="/passport/:dot" element={<Passport snapshot={snapshot} />} />
          <Route path="/integrations" element={<Integrations />} />
          <Route path="/developers" element={<Navigate to="/integrations" replace />} />
          <Route
            path="/trust-proof"
            element={<TrustProof snapshot={snapshot} onSnapshot={setSnapshot} />}
          />
          <Route path="/security" element={<Navigate to="/trust-proof" replace />} />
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
