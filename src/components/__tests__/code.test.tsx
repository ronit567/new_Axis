import { fireEvent, render } from '@testing-library/react-native';
import { TextInput } from 'react-native';
import CodeInput, { emptyCode } from '../CodeInput';

it('accepts the entire pasted or autofilled code in one native field', () => {
  const onChange = jest.fn();
  const view = render(<CodeInput value={emptyCode()} onChange={onChange} />);
  const fields = view.UNSAFE_getAllByType(TextInput);
  expect(fields).toHaveLength(1);
  expect(fields[0].props.textContentType).toBe('oneTimeCode');
  fireEvent.changeText(fields[0], '023456'.slice(0, fields[0].props.maxLength));
  expect(onChange).toHaveBeenCalledWith('023456'.split(''));
});
