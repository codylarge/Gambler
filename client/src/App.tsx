import { Navigate, Outlet, Route, Routes } from "react-router";
import { useAuth } from "./auth";
import AuthModal from "./components/AuthModal";
import Header from "./components/Header";
import Floor from "./pages/Floor";
import Play from "./pages/Play";
import Room from "./pages/Room";
import Solo from "./pages/Solo";

/** Shared page frame: header on top, current page below, login popup on top of everything. */
function Layout() {
  return (
    <div className="mx-auto max-w-6xl px-5 pb-16">
      <Header />
      <Outlet />
      <AuthModal />
    </div>
  );
}

export default function App() {
  const { loading } = useAuth();

  if (loading) {
    return (
      <div className="grid min-h-screen place-items-center">
        <img src="/assets/chips/chip_100.webp" className="h-14 w-14 animate-spin" alt="" />
      </div>
    );
  }

  return (
    <Routes>
      <Route element={<Layout />}>
        <Route path="/" element={<Floor />} />
        <Route path="/table/:gameId" element={<Room />} />
        <Route path="/table/:gameId/solo" element={<Solo />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
      {/* Full-screen game, outside the normal page frame */}
      <Route path="/table/:gameId/play" element={<Play />} />
    </Routes>
  );
}
