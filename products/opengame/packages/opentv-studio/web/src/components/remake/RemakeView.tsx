import { LazyStyle } from '../common/LazyStyle';
import adaptCss from './adapt.css?inline';
import { AdaptStudio } from './AdaptStudio';

export function RemakeView() {
  return (
    <>
      <LazyStyle id="adapt-studio" css={adaptCss} />
      <AdaptStudio />
    </>
  );
}

export default RemakeView;
