import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from '@/context/AuthContext';
import PrivateRoute from '@/components/PrivateRoute';
import AdminLayout from '@/components/layout/AdminLayout';

import Login from '@/pages/Login';
import Dashboard from '@/pages/Dashboard';
import Clients from '@/pages/Clients';
import Sales from '@/pages/Sales';
import Disputes from '@/pages/Disputes';
import Leads from '@/pages/Leads';
import LeadsDashboard from '@/pages/LeadsDashboard';
import Settings from '@/pages/Settings';
import Coupons from '@/pages/Coupons';
import Transactions from '@/pages/Transactions';
import Stores from '@/pages/Stores';
import Products from '@/pages/Products';
import BotConfig from '@/pages/BotConfig';
import LlmModels from '@/pages/LlmModels';
import WhatsAppSessions from '@/pages/WhatsAppSessions';
import WhatsAppConsults from '@/pages/WhatsAppConsults';
import SupportTickets from '@/pages/SupportTickets';
import SupportIssues from '@/pages/SupportIssues';
import EmailActivity from '@/pages/EmailActivity';
import EmailQueue from '@/pages/EmailQueue';
import ErrorLog from '@/pages/ErrorLog';
import Health from '@/pages/Health';
import RemarketingCampaigns from '@/pages/RemarketingCampaigns';
import RemarketingWorkflows from '@/pages/RemarketingWorkflows';
import WhatsAppSenderConfig from '@/pages/WhatsAppSenderConfig';
import WhatsAppTelemetry from '@/pages/WhatsAppTelemetry';
import SalesDiagnostics from '@/pages/SalesDiagnostics';
import AddonsDashboard from '@/pages/AddonsDashboard';


export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<Login />} />

          <Route
            path="/"
            element={
              <PrivateRoute>
                <AdminLayout />
              </PrivateRoute>
            }
          >
            <Route index element={<Dashboard />} />
            <Route path="clientes" element={<Clients />} />
            <Route path="vendas" element={<Sales />} />
            <Route path="adicionais" element={<AddonsDashboard />} />
            <Route path="disputas" element={<Disputes />} />
            <Route path="leads" element={<Leads />} />
            <Route path="leads/dashboard" element={<LeadsDashboard />} />
            <Route path="leads-dashboard" element={<LeadsDashboard />} />
            <Route path="diagnostico-vendas" element={<SalesDiagnostics />} />
            <Route path="configuracoes" element={<Settings />} />
            <Route path="bot" element={<BotConfig />} />
            <Route path="modelos-ia" element={<LlmModels />} />
            <Route path="cupons" element={<Coupons />} />
            <Route path="transacoes" element={<Transactions />} />
            <Route path="stores" element={<Stores />} />
            <Route path="produtos" element={<Products />} />
            <Route path="whatsapp-sessoes" element={<WhatsAppSessions />} />
            <Route path="whatsapp-consultas" element={<WhatsAppConsults />} />
            <Route path="whatsapp-chamados" element={<SupportTickets />} />
            <Route path="whatsapp-problemas" element={<SupportIssues />} />
            <Route path="whatsapp-telemetria" element={<WhatsAppTelemetry />} />

            <Route path="email-activity" element={<EmailActivity />} />
            <Route path="email-queue" element={<EmailQueue />} />
            <Route path="remarketing/campanhas" element={<RemarketingCampaigns />} />
            <Route path="remarketing/workflows" element={<RemarketingWorkflows />} />
            <Route path="remarketing/whatsapp-sender" element={<WhatsAppSenderConfig />} />
            <Route path="erros" element={<ErrorLog />} />
            <Route path="saude" element={<Health />} />
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
