import { useState, type ReactNode } from "react";
import { BrowserRouter, Routes, Route, Navigate, useNavigate } from "react-router-dom";
import { StoreProvider, useStore } from "./store/store";
import Login from "./components/Login";
import Shell from "./components/Shell";
import Waiter from "./pages/Waiter";
import WaiterForm from "./pages/WaiterForm";
import WaiterHistory from "./pages/WaiterHistory";
import Chef from "./pages/Chef";
import ChefHistory from "./pages/ChefHistory";
import Cashier from "./pages/Cashier";
import CashierPayment from "./pages/CashierPayment";
import Admin from "./pages/Admin";
import { Toaster, toast } from "sonner";
import type { Order, Role } from "./types";

interface ProtectedRouteProps {
  allowedRole: Role;
  children: ReactNode;
}

function ProtectedRoute({ allowedRole, children }: ProtectedRouteProps) {
  const { session } = useStore();

  if (!session) {
    return <Navigate to="/login" replace />;
  }

  if (session.role !== allowedRole) {
    toast.error(`Access denied: Your role (${session.role.toUpperCase()}) cannot access the ${allowedRole.toUpperCase()} dashboard.`);
    return <Navigate to={`/${session.role}`} replace />;
  }

  return <>{children}</>;
}

function RootRedirect() {
  const { session } = useStore();
  if (!session) {
    return <Navigate to="/login" replace />;
  }
  return <Navigate to={`/${session.role}`} replace />;
}

function WaiterPage() {
  const [view, setView] = useState<"dashboard" | "newOrder" | "history">("dashboard");
  const nav = [
    { label: "Dashboard", active: view === "dashboard", onClick: () => setView("dashboard") },
    { label: "New Order", active: view === "newOrder", onClick: () => setView("newOrder") },
    { label: "Order History", active: view === "history", onClick: () => setView("history") },
  ];

  return (
    <Shell nav={nav}>
      {view === "dashboard" ? (
        <Waiter onNewOrder={() => setView("newOrder")} onOpenHistory={() => setView("history")} />
      ) : view === "newOrder" ? (
        <WaiterForm onBack={() => setView("dashboard")} />
      ) : (
        <WaiterHistory />
      )}
    </Shell>
  );
}

function ChefPage({ view }: { view: "live" | "history" }) {
  const navigate = useNavigate();
  const nav = [
    { label: "Current Orders", active: view === "live", onClick: () => navigate("/chef") },
    { label: "Order History", active: view === "history", onClick: () => navigate("/chef/history") },
  ];
  return (
    <Shell nav={nav}>
      {view === "live" ? <Chef /> : <ChefHistory />}
    </Shell>
  );
}

function CashierPage() {
  const [view, setView] = useState<"dashboard" | "payment">("dashboard");
  const [payOrder, setPayOrder] = useState<Order | null>(null);
  const nav = [{ label: "Dashboard", active: view === "dashboard", onClick: () => setView("dashboard") }];

  const handlePay = (order: Order) => {
    setPayOrder(order);
    setView("payment");
  };

  return (
    <Shell nav={nav}>
      {view === "dashboard" ? (
        <Cashier onPay={handlePay} />
      ) : payOrder ? (
        <CashierPayment order={payOrder} onBack={() => setView("dashboard")} />
      ) : null}
    </Shell>
  );
}

function App() {
  return (
    <StoreProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route
            path="/admin"
            element={
              <ProtectedRoute allowedRole="admin">
                <Admin />
              </ProtectedRoute>
            }
          />
          <Route
            path="/waiter"
            element={
              <ProtectedRoute allowedRole="waiter">
                <WaiterPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/chef"
            element={
              <ProtectedRoute allowedRole="chef">
                <ChefPage view="live" />
              </ProtectedRoute>
            }
          />
          <Route
            path="/chef/history"
            element={
              <ProtectedRoute allowedRole="chef">
                <ChefPage view="history" />
              </ProtectedRoute>
            }
          />
          <Route
            path="/cashier"
            element={
              <ProtectedRoute allowedRole="cashier">
                <CashierPage />
              </ProtectedRoute>
            }
          />
          <Route path="/" element={<RootRedirect />} />
          <Route path="*" element={<RootRedirect />} />
        </Routes>
        <Toaster richColors position="bottom-right" closeButton />
      </BrowserRouter>
    </StoreProvider>
  );
}

export default App;
