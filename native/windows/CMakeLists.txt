cmake_minimum_required(VERSION 3.22)
project(QuadRoyaleNativeWin LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

add_executable(QuadRoyale WIN32
  src/main.cpp
  src/app.cpp
  src/glb_loader.cpp
  src/network.cpp
  src/audio.cpp
  src/renderer3d.cpp
  src/ui_d2d.cpp
  src/quad_ui_engine.cpp
  src/quad_ui_d2d.cpp
)

target_compile_definitions(QuadRoyale PRIVATE
  UNICODE
  _UNICODE
  NOMINMAX
  WIN32_LEAN_AND_MEAN
)

if (MSVC)
  target_compile_options(QuadRoyale PRIVATE
    /utf-8
    /W4
    /permissive-
    /EHsc
    /Zc:__cplusplus
  )
endif()

# 100% Windows SDK system libraries — zero third-party dependencies
target_link_libraries(QuadRoyale PRIVATE
  d3d11
  dxgi
  d3dcompiler
  d2d1
  dwrite
  windowscodecs
  ole32
  winhttp
  winmm
  mfplat
  mfreadwrite
  mfuuid
  shell32
  user32
  gdi32
)
