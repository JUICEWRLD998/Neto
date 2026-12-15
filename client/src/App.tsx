import { BrowserRouter, Route, Routes } from "react-router-dom";
import { Layout } from "@/components/Layout";
import { useNetoStream } from "@/lib/api";
import { Home } from "@/pages/Home";
import { LiveConsole } from "@/pages/LiveConsole";
import { LoadRoleView } from "@/pages/LoadRoleView";
import { Receipts } from "@/pages/Receipts";

export default function App() {
  const { snapshot, setSnapshot, connected } = useNetoStream();

  return (
    <BrowserRouter>
      <Layout snapshot={snapshot} connected={connected}>
        <Routes>
          <Route path="/" element={<Home snapshot={snapshot} />} />
          <Route
            path="/live"
            element={<LiveConsole snapshot={snapshot} onSnapshot={setSnapshot} />}
          />
          <Route
            path="/loads/:id"
            element={<LoadRoleView snapshot={snapshot} onSnapshot={setSnapshot} />}
          />
          <Route path="/receipts" element={<Receipts snapshot={snapshot} />} />
        </Routes>
      </Layout>
    </BrowserRouter>
  );
}
