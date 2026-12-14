import { Routes, Route, useParams, useNavigate } from 'react-router-dom'
import ProductList from '../../components/products/ProductList'
import ProductDetail from '../../components/products/ProductDetail'
import ProductForm from '../../components/products/ProductForm'

function ProductDetailPage() {
  const { id: _id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  return (
    <>
      <div className="flex items-center gap-3 mb-6">
        <button onClick={() => navigate('/productos')} className="text-sm text-gray-500 hover:underline">
          ← Productos
        </button>
      </div>
      <div className="bg-white rounded-lg border p-3 sm:p-6">
        <ProductDetail />
      </div>
    </>
  )
}

function NewProductPage() {
  const navigate = useNavigate()
  return (
    <>
      <div className="flex items-center gap-3 mb-6">
        <button onClick={() => navigate('/productos')} className="text-sm text-gray-500 hover:underline">
          ← Productos
        </button>
        <h1 className="text-2xl font-bold">Publicar producto</h1>
      </div>
      <div className="bg-white rounded-lg border p-6 max-w-2xl">
        <ProductForm />
      </div>
    </>
  )
}

export default function ProductsPage() {
  return (
    <div className="p-0 sm:p-6 max-w-6xl mx-auto">
      <Routes>
        <Route
          path="/"
          element={
            <>
              <h1 className="text-2xl font-bold mb-6">Catálogo de productos</h1>
              <ProductList />
            </>
          }
        />
        <Route path="/nuevo" element={<NewProductPage />} />
        <Route path="/:id" element={<ProductDetailPage />} />
      </Routes>
    </div>
  )
}
