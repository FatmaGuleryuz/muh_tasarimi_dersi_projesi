import { Route, Routes } from "react-router-dom";
import Layout from "./components/Layout";
import Overview from "./pages/Overview";
import CustomerRisk from "./pages/CustomerRisk";
import CustomerDetail from "./pages/CustomerDetail";
import ComingSoon from "./pages/ComingSoon";
import ModelReports from "./pages/ModelReports";
import LossAnalysis from "./pages/LossAnalysis";
import ChurnPrediction from "./pages/ChurnPrediction";
import InterventionPlans from "./pages/InterventionPlans";
import UploadPredict from "./pages/UploadPredict";
import CustomDataset from "./pages/CustomDataset";

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Overview />} />
        <Route path="musteri-riski" element={<CustomerRisk />} />
        <Route path="musteri-riski/:id" element={<CustomerDetail />} />
        <Route path="kayip-analizi" element={<LossAnalysis />} />
        <Route path="kayip-tahmini" element={<ChurnPrediction />} />
        <Route path="yukle-ve-tahmin" element={<UploadPredict />} />
        <Route path="kendi-verin" element={<CustomDataset />} />
        <Route path="mudahale-planlari" element={<InterventionPlans />} />
        <Route path="model-ve-raporlar" element={<ModelReports />} />
        <Route path="*" element={<ComingSoon title="Sayfa bulunamadı" />} />
      </Route>
    </Routes>
  );
}
